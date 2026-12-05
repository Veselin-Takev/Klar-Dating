import test from 'node:test';
import assert from 'node:assert/strict';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { verifyFirebaseIdToken } from './verifyFirebaseToken';

const fakeDecoded = { uid: 'user-123' } as DecodedIdToken;

test('verifies token cryptographically without IAM revocation lookup by default', async () => {
  const calls: Array<{ token: string; checkRevoked: boolean | undefined }> = [];
  const auth = {
    verifyIdToken: async (token: string, checkRevoked?: boolean) => {
      calls.push({ token, checkRevoked });
      return fakeDecoded;
    },
  };

  const result = await verifyFirebaseIdToken(auth, 'jwt.token.here', {});
  assert.equal(result.uid, 'user-123');
  assert.deepEqual(calls, [{ token: 'jwt.token.here', checkRevoked: false }]);
});

test('falls back to cryptographic verification when revocation IAM lookup fails', async () => {
  const calls: boolean[] = [];
  const auth = {
    verifyIdToken: async (_token: string, checkRevoked?: boolean) => {
      calls.push(Boolean(checkRevoked));
      if (checkRevoked) {
        const err = new Error('PERMISSION_DENIED') as Error & { code: string };
        err.code = 'auth/insufficient-permission';
        throw err;
      }
      return fakeDecoded;
    },
  };

  const result = await verifyFirebaseIdToken(auth, 'jwt.token.here', {
    KLAR_CHECK_REVOKED_TOKENS: 'true',
  });
  assert.equal(result.uid, 'user-123');
  assert.deepEqual(calls, [true, false]);
});

test('still rejects revoked or invalid tokens when revocation checks are enabled', async () => {
  const auth = {
    verifyIdToken: async (_token: string, checkRevoked?: boolean) => {
      const err = new Error('Token revoked') as Error & { code: string };
      err.code = checkRevoked ? 'auth/id-token-revoked' : 'auth/argument-error';
      throw err;
    },
  };

  await assert.rejects(
    () => verifyFirebaseIdToken(auth, 'bad.token.here', { KLAR_CHECK_REVOKED_TOKENS: 'true' }),
    (err: unknown) => (err as { code?: string }).code === 'auth/id-token-revoked',
  );
});
