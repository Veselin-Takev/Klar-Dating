import { AsyncLocalStorage } from 'node:async_hooks';
import type { Firestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { GoogleGenAI, type GoogleGenAIOptions, type GenerateContentParameters } from '@google/genai';
import { getDb } from './db';
import { sanitizeAiPayload } from './platform/aiPiiSanitizer';
import { observeGeminiCall } from './observability';
import { buildSystemInstruction, wrapUntrustedInput } from './platform/aiPromptSecurity';
import { assertGeminiResponseNotSafetyBlocked, DEFAULT_LLM_TIMEOUT_MS, executeLlmWithFallback, readLlmFallbackConfig, validateLlmJsonOutput, type LlmProvider } from './llmFallback';
import { requestOpenAiFallback, supportsOpenAiFallbackContents } from './openAiFallback';

export const aiRequest = new AsyncLocalStorage<{ uid: string; endpoint: string; guest: boolean; signal: AbortSignal }>();
export class AiBudgetError extends Error {
  readonly status = 429;
  constructor() { super('AI_BUDGET_EXHAUSTED'); }
}
const positiveLimit = (value: string | undefined, fallback: number) => {
  const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 100_000_000) : fallback;
};
export async function reserveAiBudget(db: Firestore, uid: string, units: number, limits: { user: number; global: number }, now = new Date()) {
  if (!uid || !Number.isSafeInteger(units) || units < 1 || ![limits.user, limits.global].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('Invalid reservation');
  const day = now.toISOString().slice(0, 10);
  const userRef = db.collection('users').doc(uid).collection('ai_budget').doc(day);
  const globalRef = db.collection('system').doc(`ai_budget_${day}`);
  return db.runTransaction(async tx => {
    const [user, global, account] = await tx.getAll(userRef, globalRef, db.collection('users').doc(uid));
    if (!account?.exists) throw new Error('AI account no longer exists');
    const userUsed = user?.data()?.reservedUnits ?? 0;
    const globalUsed = global?.data()?.reservedUnits ?? 0;
    if (!Number.isSafeInteger(userUsed) || !Number.isSafeInteger(globalUsed) || userUsed < 0 || globalUsed < 0) throw new Error('Invalid budget state');
    if (userUsed + units > limits.user || globalUsed + units > limits.global) throw new AiBudgetError();
    const expiresAt = Timestamp.fromMillis(now.getTime() + 30 * 86400_000);
    tx.set(userRef, { reservedUnits: userUsed + units, expiresAt });
    tx.set(globalRef, { reservedUnits: globalUsed + units, expiresAt });
    return { remaining: limits.user - userUsed - units };
  });
}
export function boundedGeneration(parameters: GenerateContentParameters, endpoint: string, signal: AbortSignal, timeoutMs = DEFAULT_LLM_TIMEOUT_MS): { parameters: GenerateContentParameters; units: number } {
  // Sanitize the exact provider-bound copy. Local/source data remains unchanged.
  // Inline media data is deliberately excluded from textual PII replacement.
  const sanitized = sanitizeAiPayload(parameters);
  const config = sanitized.config ?? {};
  if (!config.responseSchema || config.responseMimeType !== 'application/json') {
    throw Object.assign(new Error('AI_SCHEMA_REQUIRED'), { status: 500 });
  }

  const rawContents = sanitized.contents;
  const contents = (typeof rawContents === 'string'
    ? [{ role: 'user', parts: [{ text: wrapUntrustedInput(rawContents) }] }]
    : Array.isArray(rawContents)
      ? rawContents.map((entry: unknown) => {
          if (typeof entry === 'string') return wrapUntrustedInput(entry);
          if (!entry || typeof entry !== 'object') return entry;
          const record = entry as Record<string, unknown>;
          if (!Array.isArray(record.parts)) return record;
          return { ...record, parts: record.parts.map((part: unknown) => {
            if (!part || typeof part !== 'object') return part;
            const partRecord = part as Record<string, unknown>;
            if (typeof partRecord.text === 'string') return { ...partRecord, text: wrapUntrustedInput(partRecord.text) };
            return partRecord;
          }) };
        })
      : sanitized.contents) as GenerateContentParameters['contents'];

  const securedSystemInstruction = buildSystemInstruction(config.systemInstruction);
  // Serialized request bytes conservatively bound the provider-bound input, including schema/system instructions.
  // Media is separately bounded here; arbitrary remote fetches are never added by this wrapper.
  const bytes = Buffer.byteLength(JSON.stringify(sanitized));
  if (bytes > 64 * 1024) throw Object.assign(new Error('AI_INPUT_TOO_LARGE'), { status: 413 });
  const cap = /icebreaker|opening|quick-insight/.test(endpoint) ? 256 : endpoint === '/api/translate' ? 1024 : 2048;
  const requested = parameters.config?.maxOutputTokens;
  const output = typeof requested === 'number' && Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, cap) : cap;
  return {
    units: bytes + output + 1024,
    parameters: { ...sanitized, contents, config: { ...config, systemInstruction: securedSystemInstruction, maxOutputTokens: output, abortSignal: signal,
      // An HTTP timeout and cancellation apply at the SDK boundary, including handlers with legacy callbacks.
      httpOptions: { ...config.httpOptions, timeout: timeoutMs, retryOptions: { attempts: 1 } },
    } },
  };
}
export function createBudgetedAI(options: GoogleGenAIOptions) {
  const client = new GoogleGenAI(options);
  const fallbackConfig = readLlmFallbackConfig();

  return { models: { generateContent: async (parameters: GenerateContentParameters) => {
    const context = aiRequest.getStore();
    if (!context) throw new Error('AI request requires authenticated budget context');
    if (context.signal.aborted) throw new Error('AI request aborted');

    const bounded = boundedGeneration(parameters, context.endpoint, context.signal, fallbackConfig.timeoutMs);
    const budgetLimits = {
      user: positiveLimit(context.guest ? process.env.AI_GUEST_DAILY_UNITS : process.env.AI_USER_DAILY_UNITS, context.guest ? 20_000 : 200_000),
      global: positiveLimit(process.env.AI_GLOBAL_DAILY_UNITS, 2_000_000),
    };
    const reserveAttempt = () => reserveAiBudget(getDb(), context.uid, bounded.units, budgetLimits);

    // A local account/global budget failure must never be treated as a provider outage.
    await reserveAttempt();

    const primaryModel = typeof bounded.parameters.model === 'string'
      ? bounded.parameters.model
      : (process.env.GEMINI_MODEL || 'gemini-3.8-flash');
    type GeminiResponse = Awaited<ReturnType<typeof client.models.generateContent>>;

    const primaryProvider: LlmProvider<GenerateContentParameters, GeminiResponse> = {
      name: 'gemini',
      model: primaryModel,
      generate: (request, signal) => observeGeminiCall(context.endpoint, primaryModel,
        async () => client.models.generateContent({
          ...request,
          config: {
            ...request.config,
            abortSignal: signal,
            httpOptions: {
              ...request.config?.httpOptions,
              timeout: fallbackConfig.timeoutMs,
              retryOptions: { attempts: 1 },
            },
          },
        }),
        (result) => {
          const usage = (result as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } }).usageMetadata;
          return { inputTokens: usage?.promptTokenCount, outputTokens: usage?.candidatesTokenCount, totalTokens: usage?.totalTokenCount };
        },
      ),
    };

    const fallbackProvider: LlmProvider<GenerateContentParameters, GeminiResponse> | undefined = fallbackConfig.enabled
      ? {
          name: 'openai',
          model: fallbackConfig.model!,
          supports: (request) => supportsOpenAiFallbackContents(request.contents),
          generate: async (request, signal) => {
            // Reserve independently before OpenAI; there are no refunds after uncertain upstream billing.
            await reserveAttempt();
            const response = await requestOpenAiFallback({
              apiKey: fallbackConfig.apiKey!,
              model: fallbackConfig.model!,
              systemInstruction: request.config?.systemInstruction,
              contents: request.contents,
              responseSchema: request.config?.responseSchema,
              maxOutputTokens: request.config?.maxOutputTokens ?? 2048,
            }, signal);
            return {
              text: response.text,
              usageMetadata: {
                promptTokenCount: response.usage?.promptTokens,
                candidatesTokenCount: response.usage?.completionTokens,
                totalTokenCount: response.usage?.totalTokens,
              },
            } as unknown as GeminiResponse;
          },
        }
      : undefined;

    const routed = await executeLlmWithFallback(
      bounded.parameters,
      primaryProvider,
      fallbackProvider,
      {
        enabled: fallbackConfig.enabled,
        timeoutMs: fallbackConfig.timeoutMs,
        parentSignal: context.signal,
      },
    );

    const result = routed.response;
    // Safety/policy blocks are inspected after routing and never enter its transient-error catch.
    if (routed.metadata.provider === 'gemini') assertGeminiResponseNotSafetyBlocked(result);

    // The identical output guard and server-owned response schema validate either provider.
    validateLlmJsonOutput(
      typeof result.text === 'string' ? result.text : '',
      bounded.parameters.config?.responseSchema,
    );
    return result;
  } } };
}
