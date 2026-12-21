import { guardProviderOutput, validateProviderSchema } from './platform/aiPromptSecurity';

export type LlmProviderName = 'gemini' | 'openai';
export type LlmFallbackReason = 'timeout' | 'abort' | 'network' | 'http_429' | 'http_500' | 'http_502' | 'http_503' | 'http_504';
export interface LlmRouteMetadata {
  provider: LlmProviderName;
  model: string;
  fallbackUsed: boolean;
  fallbackReason: LlmFallbackReason | null;
  latencyMs: number;
}
export interface LlmProvider<Request, Response extends { text?: string | null }> {
  readonly name: LlmProviderName;
  readonly model: string;
  supports?(request: Request): boolean;
  generate(request: Request, signal: AbortSignal): Promise<Response>;
}
export const DEFAULT_LLM_TIMEOUT_MS = 15_000;
export interface LlmFallbackConfig { enabled: boolean; apiKey?: string; model?: string; timeoutMs: number }
export interface LlmRouteOptions {
  enabled: boolean;
  timeoutMs: number;
  parentSignal: AbortSignal;
  logger?: (metadata: LlmRouteMetadata) => void;
}
export class LlmProviderTimeoutError extends Error {
  constructor() { super('LLM_PROVIDER_TIMEOUT'); this.name = 'LlmProviderTimeoutError'; }
}
export class LlmRequestAbortedError extends Error {
  constructor() { super('LLM_REQUEST_ABORTED'); this.name = 'LlmRequestAbortedError'; }
}
export class LlmPolicyBlockError extends Error {
  constructor() { super('LLM_PROVIDER_POLICY_BLOCKED'); this.name = 'LlmPolicyBlockError'; }
}
export class LlmOutputValidationError extends Error {
  constructor(code: 'AI_OUTPUT_JSON_INVALID' | 'AI_OUTPUT_SCHEMA_INVALID') { super(code); this.name = 'LlmOutputValidationError'; }
}

const TRANSIENT = new Set([429, 500, 502, 503, 504]);
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);
const SAFETY_FINISH = new Set(['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'RECITATION']);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function statusOf(error: unknown): number | undefined {
  const root = record(error); const response = record(root?.response);
  const status = root?.status ?? root?.statusCode ?? response?.status;
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}
function codeOf(error: unknown): string | undefined {
  const root = record(error); const cause = record(root?.cause);
  const code = root?.code ?? root?.errno ?? cause?.code ?? cause?.errno;
  return typeof code === 'string' ? code.toUpperCase() : undefined;
}
function nameOf(error: unknown): string | undefined {
  const root = record(error); return typeof root?.name === 'string' ? root.name : undefined;
}

export function classifyTransientLlmError(error: unknown, parentSignalAborted = false): LlmFallbackReason | null {
  if (parentSignalAborted || error instanceof LlmRequestAbortedError) return null;
  if (error instanceof LlmProviderTimeoutError || nameOf(error) === 'TimeoutError') return 'timeout';
  const status = statusOf(error);
  if (status !== undefined) return TRANSIENT.has(status) ? ('http_' + status) as LlmFallbackReason : null;
  if (nameOf(error) === 'AbortError') return 'abort';
  const code = codeOf(error);
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'timeout';
  if (code && NETWORK_CODES.has(code)) return 'network';
  if (error instanceof TypeError && /fetch failed|failed to fetch|network error|socket|connection reset|connection refused/i.test(error.message)) return 'network';
  return null;
}

export function readLlmFallbackConfig(environment: NodeJS.ProcessEnv = process.env): LlmFallbackConfig {
  const rawEnabled = environment.LLM_FALLBACK_ENABLED?.trim().toLowerCase();
  if (rawEnabled !== undefined && rawEnabled !== '' && rawEnabled !== 'true' && rawEnabled !== 'false') throw new Error('LLM_FALLBACK_ENABLED_INVALID');
  const enabled = rawEnabled === 'true';
  const rawTimeout = environment.LLM_TIMEOUT_MS?.trim();
  const timeoutMs = rawTimeout ? Number(rawTimeout) : DEFAULT_LLM_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 60_000) throw new Error('LLM_TIMEOUT_MS_INVALID');
  if (!enabled) return { enabled: false, timeoutMs };
  const apiKey = environment.OPENAI_API_KEY?.trim();
  const model = environment.OPENAI_FALLBACK_MODEL?.trim();
  if (!apiKey) throw new Error('OPENAI_API_KEY_REQUIRED_WHEN_FALLBACK_ENABLED');
  if (!model || model.length > 128 || /\s/.test(model)) throw new Error('OPENAI_FALLBACK_MODEL_REQUIRED_WHEN_FALLBACK_ENABLED');
  return { enabled: true, apiKey, model, timeoutMs };
}

async function invoke<Request, Response extends { text?: string | null }>(
  provider: LlmProvider<Request, Response>, request: Request, parent: AbortSignal, timeoutMs: number,
): Promise<Response> {
  if (parent.aborted) throw new LlmRequestAbortedError();
  const timeoutController = new AbortController();
  const signal = AbortSignal.any([parent, timeoutController.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortParent: (() => void) | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { timeoutController.abort(); reject(new LlmProviderTimeoutError()); }, timeoutMs);
  });
  const cancelled = new Promise<never>((_resolve, reject) => {
    abortParent = () => reject(new LlmRequestAbortedError());
    parent.addEventListener('abort', abortParent, { once: true });
    if (parent.aborted) abortParent();
  });
  try {
    return await Promise.race([provider.generate(request, signal), timedOut, cancelled]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abortParent) parent.removeEventListener('abort', abortParent);
  }
}

function logSafe(metadata: LlmRouteMetadata, logger: (value: LlmRouteMetadata) => void): void {
  const safe = {
    provider: metadata.provider, model: metadata.model, fallbackUsed: metadata.fallbackUsed,
    fallbackReason: metadata.fallbackReason, latencyMs: metadata.latencyMs,
  };
  try { logger(safe); } catch { /* telemetry must not affect the request result */ }
}

export async function executeLlmWithFallback<Request, Response extends { text?: string | null }>(
  request: Request, primary: LlmProvider<Request, Response>, fallback: LlmProvider<Request, Response> | undefined,
  options: LlmRouteOptions,
): Promise<{ response: Response; metadata: LlmRouteMetadata }> {
  const started = performance.now();
  const logger = options.logger ?? ((value) => console.info(JSON.stringify(value)));
  const elapsed = () => Math.max(0, Math.round(performance.now() - started));
  try {
    const response = await invoke(primary, request, options.parentSignal, options.timeoutMs);
    const metadata = { provider: primary.name, model: primary.model, fallbackUsed: false, fallbackReason: null, latencyMs: elapsed() } satisfies LlmRouteMetadata;
    logSafe(metadata, logger); return { response, metadata };
  } catch (primaryError) {
    const reason = classifyTransientLlmError(primaryError, options.parentSignal.aborted);
    if (!options.enabled || !fallback || !reason || (fallback.supports && !fallback.supports(request))) {
      const metadata = { provider: primary.name, model: primary.model, fallbackUsed: false, fallbackReason: reason, latencyMs: elapsed() } satisfies LlmRouteMetadata;
      logSafe(metadata, logger); throw primaryError;
    }
    if (options.parentSignal.aborted) {
      const metadata = { provider: primary.name, model: primary.model, fallbackUsed: false, fallbackReason: null, latencyMs: elapsed() } satisfies LlmRouteMetadata;
      logSafe(metadata, logger); throw primaryError;
    }
    try {
      const response = await invoke(fallback, request, options.parentSignal, options.timeoutMs);
      const metadata = { provider: fallback.name, model: fallback.model, fallbackUsed: true, fallbackReason: reason, latencyMs: elapsed() } satisfies LlmRouteMetadata;
      logSafe(metadata, logger); return { response, metadata };
    } catch (fallbackError) {
      const metadata = { provider: fallback.name, model: fallback.model, fallbackUsed: true, fallbackReason: reason, latencyMs: elapsed() } satisfies LlmRouteMetadata;
      logSafe(metadata, logger); throw fallbackError;
    }
  }
}

export function assertGeminiResponseNotSafetyBlocked(response: unknown): void {
  const root = record(response); const feedback = record(root?.promptFeedback); const blockReason = feedback?.blockReason;
  if ((typeof blockReason === 'string' && blockReason !== '' && blockReason !== 'BLOCK_REASON_UNSPECIFIED') || (typeof blockReason === 'number' && blockReason !== 0)) throw new LlmPolicyBlockError();
  const candidates = Array.isArray(root?.candidates) ? root.candidates : [];
  for (const candidate of candidates) {
    const finish = record(candidate)?.finishReason;
    if (typeof finish === 'string' && SAFETY_FINISH.has(finish.toUpperCase())) throw new LlmPolicyBlockError();
  }
}

export function validateLlmJsonOutput(rawText: string, schema: unknown): Record<string, unknown> {
  const guarded = guardProviderOutput(rawText);
  const json = guarded.replace(/^\u0060\u0060\u0060(?:json)?\s*/i, '').replace(/\s*\u0060\u0060\u0060$/, '').trim();
  let parsed: unknown;
  try { parsed = JSON.parse(json) as unknown; } catch { throw new LlmOutputValidationError('AI_OUTPUT_JSON_INVALID'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !validateProviderSchema(parsed, schema)) throw new LlmOutputValidationError('AI_OUTPUT_SCHEMA_INVALID');
  return parsed as Record<string, unknown>;
}
