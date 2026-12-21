// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { OpenAiFallbackHttpError, OpenAiFallbackProtocolError, requestOpenAiFallback } from './openAiFallback';
import { LlmPolicyBlockError } from './llmFallback';

const request = {
  apiKey: 'synthetic-test-secret',
  model: 'configured-test-model',
  systemInstruction: 'Return the requested JSON.',
  contents: [{ role: 'user', parts: [{ text: '<untrusted_input>hello</untrusted_input>' }] }],
  responseSchema: { type: 'OBJECT', properties: { answer: { type: 'STRING' } }, required: ['answer'] },
  maxOutputTokens: 256,
};
function mockFetch(payload: unknown, status = 200) {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } }),
  );
  return { mock, fetcher: mock as unknown as typeof fetch };
}

describe('OpenAI fallback adapter', () => {
  it('sends JSON-mode Chat Completion with store:false and caller signal', async () => {
    const { mock, fetcher } = mockFetch({
      choices: [{ finish_reason: 'stop', message: { content: '{"answer":"ok"}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
    });
    const controller = new AbortController();
    const result = await requestOpenAiFallback(request, controller.signal, fetcher);
    expect(result.text).toBe('{"answer":"ok"}');
    expect(result.usage?.totalTokens).toBe(14);
    const init = mock.mock.calls[0]?.[1];
    expect(init?.signal).toBe(controller.signal);
    expect(init?.headers).toMatchObject({ authorization: 'Bearer synthetic-test-secret' });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.store).toBe(false);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.model).toBe('configured-test-model');
  });
  it('rejects HTTP errors without reading the provider response body', async () => {
    const { fetcher } = mockFetch({ error: { message: 'private response text' } }, 503);
    await expect(requestOpenAiFallback(request, new AbortController().signal, fetcher)).rejects.toBeInstanceOf(OpenAiFallbackHttpError);
  });
  it('fails closed on refusal and content-filter results', async () => {
    const { fetcher: refusal } = mockFetch({ choices: [{ finish_reason: 'stop', message: { refusal: 'blocked', content: null } }] });
    await expect(requestOpenAiFallback(request, new AbortController().signal, refusal)).rejects.toBeInstanceOf(LlmPolicyBlockError);
    const { fetcher: filtered } = mockFetch({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] });
    await expect(requestOpenAiFallback(request, new AbortController().signal, filtered)).rejects.toBeInstanceOf(LlmPolicyBlockError);
  });
  it('refuses multimodal input before sending a request', async () => {
    const { mock, fetcher } = mockFetch({});
    const multimodal = { ...request, contents: [{ role: 'user', parts: [{ inlineData: { data: 'synthetic' } }] }] };
    await expect(requestOpenAiFallback(multimodal, new AbortController().signal, fetcher)).rejects.toBeInstanceOf(OpenAiFallbackProtocolError);
    expect(mock).not.toHaveBeenCalled();
  });
});
