import { LlmPolicyBlockError } from './llmFallback';

export interface OpenAiFallbackRequest {
  apiKey: string;
  model: string;
  systemInstruction: unknown;
  contents: unknown;
  responseSchema: unknown;
  maxOutputTokens: number;
}
export interface OpenAiFallbackResponse {
  text: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}
export class OpenAiFallbackHttpError extends Error {
  readonly status: number;
  constructor(status: number) { super('OPENAI_FALLBACK_HTTP_ERROR'); this.name = 'OpenAiFallbackHttpError'; this.status = status; }
}
export class OpenAiFallbackProtocolError extends Error {
  constructor(code: string) { super(code); this.name = 'OpenAiFallbackProtocolError'; }
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function toMessages(contents: unknown): Array<{ role: 'user' | 'assistant'; content: string }> {
  if (typeof contents === 'string') return [{ role: 'user', content: contents }];
  if (!Array.isArray(contents) || contents.length === 0) throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_UNSUPPORTED_CONTENT');
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const entry of contents) {
    if (typeof entry === 'string') { messages.push({ role: 'user', content: entry }); continue; }
    const item = record(entry);
    const role = item?.role === 'model' ? 'assistant' : item?.role === 'user' ? 'user' : null;
    const parts = item?.parts;
    if (!role || !Array.isArray(parts) || !parts.length || Object.keys(item ?? {}).some(k => k !== 'role' && k !== 'parts')) {
      throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_UNSUPPORTED_CONTENT');
    }
    const textParts: string[] = [];
    for (const part of parts) {
      const partRecord = record(part);
      if (!partRecord || typeof partRecord.text !== 'string' || Object.keys(partRecord).some(k => k !== 'text')) {
        throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_UNSUPPORTED_CONTENT');
      }
      textParts.push(partRecord.text);
    }
    messages.push({ role, content: textParts.join('\n') });
  }
  return messages;
}
export function supportsOpenAiFallbackContents(contents: unknown): boolean {
  try { toMessages(contents); return true; } catch { return false; }
}

export async function requestOpenAiFallback(
  request: OpenAiFallbackRequest,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<OpenAiFallbackResponse> {
  if (!request.apiKey.trim() || !request.model.trim()) throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_CONFIGURATION_INVALID');
  const systemInstruction = typeof request.systemInstruction === 'string' ? request.systemInstruction.trim() : '';
  if (!systemInstruction || !request.responseSchema || !Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens < 1) {
    throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_REQUEST_INVALID');
  }
  const messages = [
    {
      role: 'system' as const,
      content: [
        systemInstruction,
        'Return exactly one JSON object and no Markdown or surrounding prose.',
        'Required application response schema: ' + JSON.stringify(request.responseSchema),
      ].join('\n\n'),
    },
    ...toMessages(request.contents),
  ];
  const response = await fetcher('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + request.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: request.model,
      messages,
      max_completion_tokens: request.maxOutputTokens,
      response_format: { type: 'json_object' },
      // store:false disables chat-completion application-state saving; it does not establish ZDR.
      store: false,
    }),
    signal,
  });
  if (!response.ok) throw new OpenAiFallbackHttpError(response.status);
  let payload: unknown;
  try { payload = await response.json() as unknown; } catch { throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_RESPONSE_INVALID'); }
  const root = record(payload);
  const choices = Array.isArray(root?.choices) ? root.choices : [];
  const choice = record(choices[0]);
  const message = record(choice?.message);
  const refusal = message?.refusal;
  if ((typeof refusal === 'string' && refusal.length > 0) || choice?.finish_reason === 'content_filter') throw new LlmPolicyBlockError();
  if (choice?.finish_reason !== 'stop' || typeof message?.content !== 'string') throw new OpenAiFallbackProtocolError('OPENAI_FALLBACK_INCOMPLETE_OUTPUT');
  const usage = record(root?.usage);
  return {
    text: message.content,
    usage: {
      promptTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
      completionTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : undefined,
      totalTokens: typeof usage?.total_tokens === 'number' ? usage.total_tokens : undefined,
    },
  };
}
