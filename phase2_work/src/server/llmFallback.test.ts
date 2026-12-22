// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  assertGeminiResponseNotSafetyBlocked, classifyTransientLlmError, executeLlmWithFallback,
  LlmPolicyBlockError, readLlmFallbackConfig, validateLlmJsonOutput, type LlmProvider,
} from './llmFallback';

const schema = { type: 'OBJECT', properties: { answer: { type: 'STRING' } }, required: ['answer'] };
type TestResponse = { text?: string | null; candidates?: Array<{ finishReason?: string }> };
const success = (text = '{"answer":"ok"}'): TestResponse => ({ text });
function providers(
  primaryCall: LlmProvider<string, TestResponse>['generate'],
  fallbackCall: LlmProvider<string, TestResponse>['generate'],
  supports = true,
) {
  return {
    primary: { name: 'gemini', model: 'gemini-test', generate: primaryCall } as LlmProvider<string, TestResponse>,
    fallback: { name: 'openai', model: 'configured-model', supports: () => supports, generate: fallbackCall } as LlmProvider<string, TestResponse>,
  };
}
function options(enabled = true, timeoutMs = 100) {
  return { enabled, timeoutMs, parentSignal: new AbortController().signal, logger: vi.fn() };
}

describe('OpenAI fallback configuration', () => {
  it('defaults to disabled and does not require credentials', () => {
    expect(readLlmFallbackConfig({} as NodeJS.ProcessEnv)).toEqual({ enabled: false, timeoutMs: 15_000 });
    expect(readLlmFallbackConfig({ LLM_FALLBACK_ENABLED: 'false' } as NodeJS.ProcessEnv).enabled).toBe(false);
  });
  it('requires key and explicitly configured model only when enabled', () => {
    expect(() => readLlmFallbackConfig({ LLM_FALLBACK_ENABLED: 'true' } as NodeJS.ProcessEnv))
      .toThrow('OPENAI_API_KEY_REQUIRED_WHEN_FALLBACK_ENABLED');
    expect(readLlmFallbackConfig({
      LLM_FALLBACK_ENABLED: 'true', OPENAI_API_KEY: 'synthetic-key', OPENAI_FALLBACK_MODEL: 'configured-model',
    } as NodeJS.ProcessEnv)).toMatchObject({ enabled: true, model: 'configured-model' });
  });
  it('rejects invalid flags and timeout values', () => {
    expect(() => readLlmFallbackConfig({ LLM_FALLBACK_ENABLED: 'yes' } as NodeJS.ProcessEnv)).toThrow('LLM_FALLBACK_ENABLED_INVALID');
    expect(readLlmFallbackConfig({ LLM_TIMEOUT_MS: '23000' } as NodeJS.ProcessEnv).timeoutMs).toBe(23_000);
    expect(() => readLlmFallbackConfig({ LLM_TIMEOUT_MS: '0' } as NodeJS.ProcessEnv)).toThrow('LLM_TIMEOUT_MS_INVALID');
    expect(() => readLlmFallbackConfig({ LLM_TIMEOUT_MS: '60001' } as NodeJS.ProcessEnv)).toThrow('LLM_TIMEOUT_MS_INVALID');
  });
});

describe('OpenAI fallback routing', () => {
  it('keeps Gemini primary when it succeeds', async () => {
    const fallbackCall = vi.fn(async () => success());
    const { primary, fallback } = providers(async () => success(), fallbackCall);
    const routed = await executeLlmWithFallback('request', primary, fallback, options());
    expect(routed.metadata.provider).toBe('gemini');
    expect(routed.metadata.fallbackUsed).toBe(false);
    expect(validateLlmJsonOutput(routed.response.text ?? '', schema)).toEqual({ answer: 'ok' });
    expect(fallbackCall).not.toHaveBeenCalled();
  });

  it.each([
    ['429', () => Promise.reject(Object.assign(new Error('rate limited'), { status: 429 }))],
    ['503', () => Promise.reject(Object.assign(new Error('unavailable'), { status: 503 }))],
    ['timeout', () => new Promise<TestResponse>(() => { /* remains pending until timeout */ })],
    ['network', () => Promise.reject(new TypeError('fetch failed'))],
    ['provider abort', () => Promise.reject(new DOMException('aborted', 'AbortError'))],
  ])('uses OpenAI for transient primary failure: %s', async (_label, primaryCall) => {
    const fallbackCall = vi.fn(async () => success('{"answer":"recovered"}'));
    const { primary, fallback } = providers(primaryCall, fallbackCall);
    const routed = await executeLlmWithFallback('request', primary, fallback, options(true, 30));
    expect(routed.metadata.provider).toBe('openai');
    expect(routed.metadata.fallbackUsed).toBe(true);
    expect(validateLlmJsonOutput(routed.response.text ?? '', schema)).toEqual({ answer: 'recovered' });
    expect(fallbackCall).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403])('does not fallback for primary HTTP %i', async status => {
    const fallbackCall = vi.fn(async () => success());
    const failure = Object.assign(new Error('primary rejected'), { status });
    const { primary, fallback } = providers(async () => { throw failure; }, fallbackCall);
    await expect(executeLlmWithFallback('request', primary, fallback, options())).rejects.toBe(failure);
    expect(fallbackCall).not.toHaveBeenCalled();
  });

  it('does not fallback after a Gemini safety block', async () => {
    const fallbackCall = vi.fn(async () => success());
    const { primary, fallback } = providers(async () => ({ text: '', candidates: [{ finishReason: 'SAFETY' }] }), fallbackCall);
    const routed = await executeLlmWithFallback('request', primary, fallback, options());
    expect(() => assertGeminiResponseNotSafetyBlocked(routed.response)).toThrow(LlmPolicyBlockError);
    expect(fallbackCall).not.toHaveBeenCalled();
  });

  it('does not fallback when disabled or payload unsupported', async () => {
    const fallbackCall = vi.fn(async () => success());
    const failure = Object.assign(new Error('primary unavailable'), { status: 503 });
    const first = providers(async () => { throw failure; }, fallbackCall);
    await expect(executeLlmWithFallback('request', first.primary, first.fallback, options(false))).rejects.toBe(failure);
    const second = providers(async () => { throw failure; }, fallbackCall, false);
    await expect(executeLlmWithFallback('request', second.primary, second.fallback, options())).rejects.toBe(failure);
    expect(fallbackCall).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', '{bad-json}', 'AI_OUTPUT_JSON_INVALID'],
    ['schema mismatch', '{"answer":9}', 'AI_OUTPUT_SCHEMA_INVALID'],
  ])('fails closed on OpenAI %s', async (_label, text, code) => {
    const fallbackCall = vi.fn(async () => success(text));
    const { primary, fallback } = providers(async () => { throw Object.assign(new Error('down'), { status: 503 }); }, fallbackCall);
    const routed = await executeLlmWithFallback('request', primary, fallback, options());
    expect(() => validateLlmJsonOutput(routed.response.text ?? '', schema)).toThrow(code);
    expect(routed.metadata.fallbackUsed).toBe(true);
  });

  it('does not fallback when caller cancellation aborts the request', async () => {
    const controller = new AbortController();
    const fallbackCall = vi.fn(async () => success());
    const { primary, fallback } = providers(
      async (_request, signal) => new Promise<TestResponse>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
      fallbackCall,
    );
    const pending = executeLlmWithFallback('request', primary, fallback, { enabled: true, timeoutMs: 5000, parentSignal: controller.signal, logger: vi.fn() });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'LlmRequestAbortedError' });
    expect(fallbackCall).not.toHaveBeenCalled();
  });

  it('classifies only the approved transient HTTP set', () => {
    for (const status of [429, 500, 502, 503, 504]) expect(classifyTransientLlmError({ status })).not.toBeNull();
    for (const status of [400, 401, 403, 404, 422]) expect(classifyTransientLlmError({ status })).toBeNull();
  });
});
