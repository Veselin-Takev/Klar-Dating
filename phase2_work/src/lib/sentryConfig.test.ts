import { describe, it, expect } from 'vitest';
import { isValidSentryDsn, resolveSentryDsn } from './sentryConfig';

describe('sentryConfig', () => {
  it('rejects empty and placeholder DSNs', () => {
    expect(isValidSentryDsn('')).toBe(false);
    expect(isValidSentryDsn('dummy-dev-value')).toBe(false);
    expect(isValidSentryDsn('not-a-url')).toBe(false);
    expect(isValidSentryDsn('https://example.com/123')).toBe(false);
  });

  it('accepts standard Sentry DSN URLs', () => {
    expect(isValidSentryDsn('https://abc123def456@o12345.ingest.sentry.io/67890')).toBe(true);
  });

  it('resolveSentryDsn returns null outside production or for invalid DSNs', () => {
    const valid = 'https://abc123def456@o12345.ingest.sentry.io/67890';
    expect(resolveSentryDsn(valid, false)).toBeNull();
    expect(resolveSentryDsn('dummy-dev-value', true)).toBeNull();
    expect(resolveSentryDsn(valid, true)).toBe(valid);
  });
});