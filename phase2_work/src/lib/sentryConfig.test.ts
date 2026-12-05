import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidSentryDsn, resolveSentryDsn } from './sentryConfig';

test('rejects empty and placeholder DSNs', () => {
  assert.equal(isValidSentryDsn(''), false);
  assert.equal(isValidSentryDsn('dummy-dev-value'), false);
  assert.equal(isValidSentryDsn('https://example.com/no-key'), false);
  assert.equal(isValidSentryDsn('https://key@example.com/not-numeric'), false);
  assert.equal(isValidSentryDsn(undefined), false);
});

test('accepts standard Sentry DSN URLs', () => {
  assert.equal(isValidSentryDsn('https://abcdef123456@o12345.ingest.sentry.io/67890'), true);
  assert.equal(isValidSentryDsn('https://abcdef@sentry.example.com/prefix/42'), true);
});

test('resolveSentryDsn returns null outside production or for invalid DSNs', () => {
  const valid = 'https://abcdef123456@o12345.ingest.sentry.io/67890';
  assert.equal(resolveSentryDsn(valid, false), null);
  assert.equal(resolveSentryDsn('dummy-dev-value', true), null);
  assert.equal(resolveSentryDsn(`  ${valid}  `, true), valid);
});
