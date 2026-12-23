// @vitest-environment node
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTrustSignalsRouter } from '../src/server/routes/trustSignals';

let server: Server | undefined;

async function startServer(provider: string, tokenName: string | undefined) {
  const set = vi.fn().mockResolvedValue(undefined);
  const get = vi.fn().mockResolvedValue({
    exists: true,
    data: () => ({ name: 'Alice Smith', isVerified: true, verificationStatus: 'verified' }),
  });
  const db = {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get, set })),
    })),
  } as unknown as Firestore;

  const app = express();
  app.use((req, _res, next) => {
    req.user = {
      uid: 'user-1',
      ...(tokenName ? { name: tokenName } : {}),
      firebase: { sign_in_provider: provider },
    } as DecodedIdToken;
    next();
  });
  app.use('/api', createTrustSignalsRouter({
    getFirestore: () => db,
    now: () => new Date('2026-12-23T10:00:00.000Z'),
  }));

  server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server?.once('error', reject);
    server?.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test_server_address_unavailable');
  return { url: `http://127.0.0.1:${address.port}/api/trust-signals/evaluate`, set };
}

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server?.close(error => error ? reject(error) : resolve());
  });
  server = undefined;
  vi.unstubAllEnvs();
});

describe('trust-signals route', () => {
  it('stores only a separate trustSignals object and leaves KYC fields out of the write', async () => {
    vi.stubEnv('TRUST_SIGNALS_UI_ENABLED', 'false');
    const { url, set } = await startServer('google.com', 'Alice Smith');
    const response = await fetch(url, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      trustSignals: {
        nameMatchStatus: 'match',
        evaluatedAt: '2026-12-23T10:00:00.000Z',
      },
      uiEnabled: false,
    });
    expect(set).toHaveBeenCalledWith({
      trustSignals: {
        nameMatchStatus: 'match',
        evaluatedAt: '2026-12-23T10:00:00.000Z',
      },
    }, { merge: true });
    const serializedWrite = JSON.stringify(set.mock.calls[0]?.[0]);
    expect(serializedWrite).not.toContain('isVerified');
    expect(serializedWrite).not.toContain('verificationStatus');
  });

  it('does not write trust metadata for anonymous Firebase sessions', async () => {
    const { url, set } = await startServer('anonymous', undefined);
    const response = await fetch(url, { method: 'POST' });
    expect(response.status).toBe(204);
    expect(set).not.toHaveBeenCalled();
  });

  it('does not treat password-authenticated names as Google SSO evidence', async () => {
    const { url, set } = await startServer('password', 'Alice Smith');
    const response = await fetch(url, { method: 'POST' });
    expect(response.status).toBe(204);
    expect(set).not.toHaveBeenCalled();
  });
});
