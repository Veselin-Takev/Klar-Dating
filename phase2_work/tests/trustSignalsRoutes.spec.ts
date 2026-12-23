// @vitest-environment node
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AuthErrorCode, FirebaseAuthError, type DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireAuth } from '../src/server/middleware/requireAuth';
import { createTrustSignalsRouter } from '../src/server/routes/trustSignals';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  getDb: vi.fn(),
  getServerFirebaseApp: vi.fn(),
  verifyIdToken: vi.fn(),
}));

vi.mock('firebase-admin/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase-admin/auth')>(),
  getAuth: mocks.getAuth,
}));
vi.mock('../src/server/db', () => ({
  getDb: mocks.getDb,
  getServerFirebaseApp: mocks.getServerFirebaseApp,
}));

const validToken = 'header.payload.signature';
const evaluatedAt = '2026-12-23T10:00:00.000Z';
type VerificationStatus = 'none' | 'pending' | 'verified' | 'rejected';
type UserDocument = {
  name: string;
  isVerified: boolean;
  verificationStatus: VerificationStatus;
  verificationProvider: string;
  trustSignals?: { nameMatchStatus: string; evaluatedAt: string };
};
type RecordedWrite = {
  payload: Record<string, unknown>;
  options: { merge?: boolean };
};

const servers: Server[] = [];

function decodedToken(provider: string, name?: string): DecodedIdToken {
  return {
    uid: 'user-1',
    firebase: { sign_in_provider: provider },
    ...(name === undefined ? {} : { name }),
  } as unknown as DecodedIdToken;
}

function revokedTokenError(): FirebaseAuthError {
  const error = Object.create(FirebaseAuthError.prototype) as FirebaseAuthError;
  Object.defineProperty(error, 'hasCode', {
    value: (code: (typeof AuthErrorCode)[keyof typeof AuthErrorCode]) => code === AuthErrorCode.ID_TOKEN_REVOKED,
  });
  return error;
}

async function startServer(
  token: DecodedIdToken,
  initialProfile: UserDocument = {
    name: 'Alice Smith',
    isVerified: true,
    verificationStatus: 'verified',
    verificationProvider: 'didit',
  },
) {
  vi.clearAllMocks();
  let profile = { ...initialProfile };
  const writes: RecordedWrite[] = [];
  const userRef = {
    get: vi.fn(async () => ({ exists: true, data: () => profile })),
    set: vi.fn(async (payload: Record<string, unknown>, options: { merge?: boolean }) => {
      writes.push({ payload: structuredClone(payload), options: { ...options } });
      if (options.merge) {
        const incomingTrustSignals = payload.trustSignals;
        profile = {
          ...profile,
          ...payload,
          ...(incomingTrustSignals && typeof incomingTrustSignals === 'object'
            ? { trustSignals: { ...(profile.trustSignals ?? {}), ...(incomingTrustSignals as Record<string, string>) } }
            : {}),
        } as UserDocument;
      } else {
        profile = payload as unknown as UserDocument;
      }
    }),
  };
  const deletionRef = { get: vi.fn().mockResolvedValue({ exists: false }) };
  const db = {
    collection: vi.fn((name: string) => {
      if (name === 'users') return { doc: vi.fn(() => userRef) };
      if (name === 'account_deletions') return { doc: vi.fn(() => deletionRef) };
      throw new Error('unexpected_collection');
    }),
  } as unknown as Firestore;

  mocks.getServerFirebaseApp.mockReturnValue({ name: '[DEFAULT]' });
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken });
  mocks.verifyIdToken.mockResolvedValue(token);
  mocks.getDb.mockReturnValue(db);

  const app = express();
  app.use(express.json());
  app.use('/api', requireAuth, createTrustSignalsRouter({
    getFirestore: () => db,
    now: () => new Date(evaluatedAt),
  }));

  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/api/trust-signals/evaluate`,
    writes,
    userRef,
    getProfile: () => profile,
  };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  })));
  vi.unstubAllEnvs();
});

describe('trust-signals route behind the real requireAuth middleware', () => {
  it('returns 401 without a Bearer token and for a revoked token, without a Firestore write', async () => {
    const missing = await startServer(decodedToken('google.com', 'Alice Smith'));
    const missingResponse = await fetch(missing.url, { method: 'POST' });
    expect(missingResponse.status).toBe(401);
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    expect(missing.userRef.get).not.toHaveBeenCalled();
    expect(missing.writes).toEqual([]);

    const revoked = await startServer(decodedToken('google.com', 'Alice Smith'));
    mocks.verifyIdToken.mockRejectedValueOnce(revokedTokenError());
    const revokedResponse = await fetch(revoked.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` },
    });
    expect(mocks.verifyIdToken).toHaveBeenCalledWith(validToken, true);
    expect(revokedResponse.status).toBe(401);
    expect(revoked.userRef.get).not.toHaveBeenCalled();
    expect(revoked.writes).toEqual([]);
  });

  it('records unavailable when a verified Google token has no name claim and never writes a raw name', async () => {
    const context = await startServer(decodedToken('google.com'));
    const response = await fetch(context.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` },
    });

    expect(mocks.verifyIdToken).toHaveBeenCalledWith(validToken, true);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      trustSignals: { nameMatchStatus: 'unavailable', evaluatedAt },
    });
    expect(context.writes).toHaveLength(1);
    expect(context.writes[0]?.payload).toEqual({
      trustSignals: { nameMatchStatus: 'unavailable', evaluatedAt },
    });
    expect(JSON.stringify(context.writes[0]?.payload)).not.toContain('Alice Smith');
  });

  it('ignores provider and name spoofing in body, query and headers; only verified token claims decide', async () => {
    const password = await startServer(decodedToken('password', 'Mallory Spoofed'));
    const passwordResponse = await fetch(
      `${password.url}?provider=google.com&name=Alice%20Smith`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${validToken}`,
          'Content-Type': 'application/json',
          'x-provider': 'google.com',
          'x-user-name': 'Alice Smith',
        },
        body: JSON.stringify({ provider: 'google.com', name: 'Alice Smith' }),
      },
    );
    expect(passwordResponse.status).toBe(204);
    expect(password.writes).toEqual([]);

    const google = await startServer(decodedToken('google.com', 'Alice Smith'));
    const googleResponse = await fetch(
      `${google.url}?provider=password&name=Different%20Query%20Name`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${validToken}`,
          'Content-Type': 'application/json',
          'x-provider': 'password',
          'x-user-name': 'Different Header Name',
        },
        body: JSON.stringify({ provider: 'password', name: 'Different Body Name' }),
      },
    );
    expect(googleResponse.status).toBe(200);
    expect(await googleResponse.json()).toMatchObject({
      trustSignals: { nameMatchStatus: 'match', evaluatedAt },
    });
    expect(google.writes[0]?.payload).toEqual({
      trustSignals: { nameMatchStatus: 'match', evaluatedAt },
    });
    expect(JSON.stringify(google.writes[0]?.payload)).not.toMatch(/Different (Body|Query|Header) Name/);
  });

  it('merges only trustSignals and preserves existing KYC fields in a stateful user document', async () => {
    const context = await startServer(decodedToken('google.com', 'Alice Smith'), {
      name: 'Alice Smith',
      isVerified: true,
      verificationStatus: 'verified',
      verificationProvider: 'didit',
    });
    const response = await fetch(context.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}` },
    });

    expect(response.status).toBe(200);
    expect(context.writes).toEqual([{
      payload: { trustSignals: { nameMatchStatus: 'match', evaluatedAt } },
      options: { merge: true },
    }]);
    expect(Object.keys(context.writes[0]!.payload)).toEqual(['trustSignals']);
    expect(Object.keys(context.writes[0]!.payload.trustSignals as Record<string, unknown>).sort())
      .toEqual(['evaluatedAt', 'nameMatchStatus']);
    expect(context.getProfile()).toMatchObject({
      isVerified: true,
      verificationStatus: 'verified',
      verificationProvider: 'didit',
      trustSignals: { nameMatchStatus: 'match', evaluatedAt },
    });
  });
});
