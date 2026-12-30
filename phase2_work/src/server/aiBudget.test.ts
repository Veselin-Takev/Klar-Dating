// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aiRequest,
  AiConsentRequiredError,
  boundedGeneration,
  createBudgetedAI,
  createMandatorySafetyAI,
  MANDATORY_SAFETY_AI_ACTIVATED,
  MandatorySafetyAiDisabledError,
} from './aiBudget';

const responseSchema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] };
const jsonConfig = { responseMimeType: 'application/json' as const, responseSchema };

describe('AI provider cost boundary', () => {
  afterEach(() => {
    delete process.env.MANDATORY_SAFETY_AI_LEGAL_APPROVED;
    delete process.env.LLM_FALLBACK_ENABLED;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_FALLBACK_MODEL;
    vi.restoreAllMocks();
  });

  it('caps output and disables hidden SDK retries even if callers request more', () => {
    const signal = new AbortController().signal;
    const result = boundedGeneration({ model: 'test', contents: 'hello', config: { ...jsonConfig, maxOutputTokens: 5000, httpOptions: { timeout: 90000, retryOptions: { attempts: 5 } } } }, '/api/icebreakers', signal);
    expect(result.parameters.config).toMatchObject({ maxOutputTokens: 256, abortSignal: signal, httpOptions: { timeout: 15000, retryOptions: { attempts: 1 } } });
    expect(result.units).toBeGreaterThan(256 + 1024);
  });
  it('keeps smaller caller limits and refuses oversized input before billing', () => {
    const signal = new AbortController().signal;
    expect(boundedGeneration({ model: 'test', contents: 'hello', config: { ...jsonConfig, maxOutputTokens: 32 } }, '/api/chat', signal).parameters.config?.maxOutputTokens).toBe(32);
    expect(() => boundedGeneration({ model: 'test', contents: 'x'.repeat(65537), config: jsonConfig }, '/api/chat', signal)).toThrow('AI_INPUT_TOO_LARGE');
  });
  it('refuses calls outside an authenticated request context', async () => {
    await expect(createBudgetedAI({ apiKey: 'not-a-real-key' }).models.generateContent({ model: 'test', contents: 'hello' })).rejects.toThrow('authenticated budget context');
  });
  it('fails closed when ki_auswertung consent is denied on optional AI calls', async () => {
    const signal = new AbortController().signal;
    const client = createBudgetedAI({ apiKey: 'not-a-real-key' });
    await expect(
      aiRequest.run(
        {
          uid: 'user-no-consent',
          endpoint: '/api/ai-passgenauigkeit',
          guest: false,
          purpose: 'optional_ai_feature',
          consentState: 'denied',
          signal,
        },
        () => client.models.generateContent({ model: 'test', contents: 'hello', config: jsonConfig }),
      ),
    ).rejects.toBeInstanceOf(AiConsentRequiredError);
  });
  it('restricts createMandatorySafetyAI strictly to POST /api/messages/send mandatory_chat_safety_screening', async () => {
    const signal = new AbortController().signal;
    const safetyClient = createMandatorySafetyAI({ apiKey: 'not-a-real-key' });
    for (const ctx of [
      { endpoint: '/api/check-safety', purpose: 'mandatory_chat_safety_screening' as const },
      { endpoint: '/api/ai-passgenauigkeit', purpose: 'mandatory_chat_safety_screening' as const },
      { endpoint: '/api/ai-coach', purpose: 'optional_ai_feature' as const },
      { endpoint: '/api/messages/send', purpose: 'optional_ai_feature' as const },
    ]) {
      await expect(
        aiRequest.run(
          {
            uid: 'user-safety-boundary',
            endpoint: ctx.endpoint,
            guest: false,
            purpose: ctx.purpose,
            consentState: 'denied',
            signal,
          },
          () => safetyClient.models.generateContent({ model: 'test', contents: 'hello', config: jsonConfig }),
        ),
      ).rejects.toBeInstanceOf(AiConsentRequiredError);
    }
  });
  it('CR-01: keeps MANDATORY_SAFETY_AI_ACTIVATED false and fails closed even with env vars and optional consent', async () => {
    expect(MANDATORY_SAFETY_AI_ACTIVATED).toBe(false);
    process.env.MANDATORY_SAFETY_AI_LEGAL_APPROVED = 'true';
    process.env.LLM_FALLBACK_ENABLED = 'true';
    process.env.OPENAI_API_KEY = 'sk-test-must-never-be-called';
    process.env.OPENAI_FALLBACK_MODEL = 'gpt-4o-mini';

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const signal = new AbortController().signal;
    const safetyClient = createMandatorySafetyAI({ apiKey: 'gemini-key-must-never-be-called' });

    for (const consentState of ['denied', 'verified'] as const) {
      await expect(
        aiRequest.run(
          {
            uid: 'user-cr01',
            endpoint: '/api/messages/send',
            guest: false,
            purpose: 'mandatory_chat_safety_screening',
            consentState,
            signal,
          },
          () => safetyClient.models.generateContent({ model: 'test', contents: 'private chat', config: jsonConfig }),
        ),
      ).rejects.toBeInstanceOf(MandatorySafetyAiDisabledError);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('budget exhaustion, consent, and mandatory safety retry policy', () => {
  it('does not retry a locally exhausted daily budget', async () => {
    const { rufeKi } = await import('./kiAufruf');
    const { AiBudgetError } = await import('./aiBudget');
    let attempts = 0;
    expect(await rufeKi(async () => { attempts++; throw new AiBudgetError(); })).toEqual({ ok: false, code: 'ki_kontingent' });
    expect(attempts).toBe(1);
  });
  it('does not retry or return curated fallback on AiConsentRequiredError', async () => {
    const { beantworte } = await import('./kiAufruf');
    let attempts = 0;
    const res = await beantworte(
      '/api/ai-coach',
      async () => {
        attempts++;
        throw new AiConsentRequiredError();
      },
      { kuratiert: { text: 'should never be returned' } },
    );
    expect(attempts).toBe(1);
    expect(res.status).toBe(403);
    expect(res.koerper).toMatchObject({ code: 'einwilligung_fehlt' });
  });
  it('CR-01: does not retry or return curated fallback on MandatorySafetyAiDisabledError', async () => {
    const { beantworte } = await import('./kiAufruf');
    let attempts = 0;
    const res = await beantworte(
      '/api/messages/send',
      async () => {
        attempts++;
        throw new MandatorySafetyAiDisabledError();
      },
      { kuratiert: { isFlagged: false } },
    );
    expect(attempts).toBe(1);
    expect(res.status).toBe(503);
    expect(res.koerper).toMatchObject({ code: 'safety_screening_unavailable' });
  });
});
