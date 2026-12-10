export interface SanitizedResult<T> {
  value: T;
  redactedCount: number;
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{7,}\d)/g;

export function sanitizeProviderText(input: string): SanitizedResult<string> {
  let redactedCount = 0;
  const value = input
    .replace(EMAIL_RE, () => {
      redactedCount += 1;
      return '[REDACTED_EMAIL]';
    })
    .replace(PHONE_RE, () => {
      redactedCount += 1;
      return '[REDACTED_PHONE]';
    });
  return { value, redactedCount };
}

export function sanitizeProviderPayload<T>(payload: T): SanitizedResult<T> {
  let redactedCount = 0;
  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const res = sanitizeProviderText(node);
      redactedCount += res.redactedCount;
      return res.value;
    }
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  };
  return { value: visit(payload) as T, redactedCount };
}
