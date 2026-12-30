// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const generateContentMock = vi.fn();
const openAiFallbackMock = vi.fn();
const translateTextMock = vi.fn();

type UserRecord = Record<string, unknown>;
const userStore = new Map<string, UserRecord>();
const docStore = new Map<string, Record<string, unknown>>();
const deletedAccounts = new Set<string>();
const failingUserGets = new Set<string>();
const observedChatIds: string[] = [];

function makeDocRef(path: string) {
  return {
    path,
    id: path.split('/').pop() ?? '',
    get: async () => {
      if (path.startsWith('account_deletions/')) {
        const uid = path.slice('account_deletions/'.length);
        const exists = deletedAccounts.has(uid);
        return { exists, id: uid, data: () => (exists ? { status: 'pending' } : undefined) };
      }
      if (path.startsWith('users/') && path.split('/').length === 2) {
        const uid = path.slice('users/'.length);
        if (failingUserGets.has(uid)) {
          throw new Error('simulated_firestore_unavailable');
        }
        const data = userStore.get(uid);
        return { exists: Boolean(data), id: uid, data: () => (data ? { ...data } : undefined) };
      }
      if (path.startsWith('chats/') && path.split('/').length === 2) {
        observedChatIds.push(path.slice('chats/'.length));
      }
      const data = docStore.get(path);
      return { exists: Boolean(data), id: path.split('/').pop() ?? '', data: () => (data ? { ...data } : undefined) };
    },
    set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      if (path.startsWith('users/') && path.split('/').length === 2) {
        const uid = path.slice('users/'.length);
        const prev = opts?.merge ? (userStore.get(uid) ?? {}) : {};
        userStore.set(uid, { ...prev, ...data });
        return;
      }
      const prev = opts?.merge ? (docStore.get(path) ?? {}) : {};
      docStore.set(path, { ...prev, ...data });
    },
    create: async (data: Record<string, unknown>) => {
      docStore.set(path, { ...data });
    },
    update: async (data: Record<string, unknown>) => {
      const prev = docStore.get(path) ?? {};
      docStore.set(path, { ...prev, ...data });
    },
    delete: async () => {
      docStore.delete(path);
    },
    collection: (sub: string) => makeCollectionRef(`${path}/${sub}`),
  };
}

function makeCollectionRef(prefix: string) {
  return {
    doc: (id?: string) => makeDocRef(`${prefix}/${id ?? `auto-${Math.random().toString(36).slice(2, 10)}`}`),
    add: async (data: Record<string, unknown>) => {
      const ref = makeDocRef(`${prefix}/auto-${Math.random().toString(36).slice(2, 10)}`);
      await ref.create(data);
      return ref;
    },
    where: () => ({
      limit: () => ({ get: async () => ({ empty: true, docs: [], size: 0 }) }),
      get: async () => ({ empty: true, docs: [], size: 0 }),
    }),
    get: async () => ({ empty: true, docs: [], size: 0 }),
  };
}

const fakeDb = {
  collection: (name: string) => makeCollectionRef(name),
  doc: (path: string) => makeDocRef(path),
  runTransaction: async <T>(fn: (tx: {
    get: (ref: ReturnType<typeof makeDocRef>) => Promise<unknown>;
    getAll: (...refs: Array<ReturnType<typeof makeDocRef>>) => Promise<unknown[]>;
    set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
    create: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => void;
    update: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => void;
    delete: (ref: ReturnType<typeof makeDocRef>) => void;
  }) => Promise<T>): Promise<T> => {
    const writes: Array<() => Promise<void>> = [];
    const tx = {
      get: (ref: ReturnType<typeof makeDocRef>) => ref.get(),
      getAll: (...refs: Array<ReturnType<typeof makeDocRef>>) => Promise.all(refs.map((r) => r.get())),
      set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        writes.push(() => ref.set(data, opts));
      },
      create: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => {
        writes.push(() => ref.create(data));
      },
      update: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => {
        writes.push(() => ref.update(data));
      },
      delete: (ref: ReturnType<typeof makeDocRef>) => {
        writes.push(() => ref.delete());
      },
    };
    const result = await fn(tx);
    for (const write of writes) await write();
    return result;
  },
};

const tokenMap = new Map<string, Record<string, unknown>>();

vi.mock('firebase-admin/auth', () => {
  class MockFirebaseAuthError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
    hasCode(code: string) {
      return this.code === code;
    }
  }
  return {
    AuthErrorCode: {
      INVALID_ARGUMENT: 'auth/invalid-argument',
      INVALID_ID_TOKEN: 'auth/invalid-id-token',
      ID_TOKEN_EXPIRED: 'auth/id-token-expired',
      ID_TOKEN_REVOKED: 'auth/id-token-revoked',
      USER_DISABLED: 'auth/user-disabled',
      USER_NOT_FOUND: 'auth/user-not-found',
    },
    FirebaseAuthError: MockFirebaseAuthError,
    getAuth: () => ({
      verifyIdToken: async (token: string, checkRevoked?: boolean) => {
        if (checkRevoked !== true) throw new Error('checkRevoked must be true');
        const decoded = tokenMap.get(token);
        if (!decoded) throw new MockFirebaseAuthError('auth/invalid-id-token');
        return decoded;
      },
      getUser: async (uid: string) => ({ uid, disabled: false, customClaims: {} }),
    }),
  };
});

vi.mock('../src/server/db', () => ({
  getServerFirebaseApp: () => ({ name: 'test-app' }),
  initServerDb: async () => fakeDb,
  getDb: () => fakeDb,
  runObservedTransaction: async <T>(_db: unknown, _op: string, fn: (tx: unknown) => Promise<T>) => fakeDb.runTransaction(fn),
  FieldValue: {
    serverTimestamp: () => new Date(),
    delete: () => undefined,
  },
}));

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    models = {
      generateContent: (...args: unknown[]) => generateContentMock(...args),
    };
  }
  return {
    GoogleGenAI: MockGoogleGenAI,
    Type: {
      OBJECT: 'OBJECT',
      ARRAY: 'ARRAY',
      STRING: 'STRING',
      INTEGER: 'INTEGER',
      NUMBER: 'NUMBER',
      BOOLEAN: 'BOOLEAN',
    },
  };
});

vi.mock('../src/server/openAiFallback', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/server/openAiFallback')>();
  return {
    ...actual,
    requestOpenAiFallback: (...args: unknown[]) => openAiFallbackMock(...args),
  };
});

vi.mock('../src/server/translationService', () => ({
  translateText: (...args: unknown[]) => translateTextMock(...args),
}));

const ADULT_WITH_CONSENT_TOKEN = 'header.adultconsent.sig';
const ADULT_NO_CONSENT_TOKEN = 'header.adultnoconsent.sig';
const ADULT_MISSING_CONSENT_TOKEN = 'header.adultmissingconsent.sig';
const ADULT_OUTDATED_CONSENT_TOKEN = 'header.adultoutdatedconsent.sig';
const ADULT_REVOKED_TOKEN = 'header.adultrevoked.sig';
const ADULT_DB_ERROR_TOKEN = 'header.adultdberror.sig';
const GUEST_WITH_CONSENT_TOKEN = 'header.guestconsent.sig';
const GUEST_NO_CONSENT_TOKEN = 'header.guestnoconsent.sig';
const GUEST_LIMIT_TOKEN = 'header.guestlimit.sig';

let server: Server;
let serverPort = 0;
let baseUrl = '';

function requestApi(pathWithQuery: string, token?: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return fetch(`${baseUrl}${pathWithQuery}`, { ...init, headers });
}

/** Sends the literal wire request-target without client-side WHATWG URL dot-segment normalization. */
function rawHttpRequest(
  rawPath: string,
  token?: string,
  method = 'POST',
  body?: string,
): Promise<{ status: number; json: () => Promise<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(body));
    }
    const req = http.request(
      { host: '127.0.0.1', port: serverPort, path: rawPath, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            json: async () => (text ? (JSON.parse(text) as Record<string, unknown>) : {}),
          });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

beforeAll(async () => {
  process.env.KLAR_NICHT_STARTEN = '1';
  process.env.NODE_ENV = 'test';
  process.env.GEMINI_API_KEY = 'test-mock-gemini-key';
  process.env.AUDIT_LOG_SECRET_KEY = 'a'.repeat(48);
  process.env.CONSENT_AUDIT_SECRET = 'b'.repeat(48);

  const nowSec = Math.floor(Date.now() / 1000);
  tokenMap.set(ADULT_WITH_CONSENT_TOKEN, { uid: 'u-consent', email: 'consent@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(ADULT_NO_CONSENT_TOKEN, { uid: 'u-noconsent', email: 'noconsent@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(ADULT_MISSING_CONSENT_TOKEN, { uid: 'u-missingconsent', email: 'missing@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(ADULT_OUTDATED_CONSENT_TOKEN, { uid: 'u-outdatedconsent', email: 'outdated@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(ADULT_REVOKED_TOKEN, { uid: 'u-revoked', email: 'revoked@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(ADULT_DB_ERROR_TOKEN, { uid: 'u-dberror', email: 'dberror@example.test', auth_time: nowSec, firebase: { sign_in_provider: 'password' } });
  tokenMap.set(GUEST_WITH_CONSENT_TOKEN, { uid: 'g-consent', auth_time: nowSec, firebase: { sign_in_provider: 'anonymous' } });
  tokenMap.set(GUEST_NO_CONSENT_TOKEN, { uid: 'g-noconsent', auth_time: nowSec, firebase: { sign_in_provider: 'anonymous' } });
  tokenMap.set(GUEST_LIMIT_TOKEN, { uid: 'g-limit', auth_time: nowSec, firebase: { sign_in_provider: 'anonymous' } });

  const { baueApp } = await import('../server');
  const app = await baueApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  serverPort = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${serverPort}`;
}, 30_000);

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

beforeEach(() => {
  generateContentMock.mockReset();
  openAiFallbackMock.mockReset();
  translateTextMock.mockReset();
  userStore.clear();
  docStore.clear();
  deletedAccounts.clear();
  failingUserGets.clear();
  observedChatIds.length = 0;
  delete process.env.LLM_FALLBACK_ENABLED;
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_FALLBACK_MODEL;
  delete process.env.MANDATORY_SAFETY_AI_LEGAL_APPROVED;

  const grantedConsent = {
    version: 1,
    erteiltAm: new Date().toISOString(),
    zwecke: { notwendig: true, ki_auswertung: true, fehlerberichte: false, produktanalyse: false },
    widerrufenAm: null,
  };
  const deniedConsent = {
    version: 1,
    erteiltAm: new Date().toISOString(),
    zwecke: { notwendig: true, ki_auswertung: false, fehlerberichte: false, produktanalyse: false },
    widerrufenAm: null,
  };
  const outdatedConsent = {
    version: 0,
    erteiltAm: new Date().toISOString(),
    zwecke: { notwendig: true, ki_auswertung: true, fehlerberichte: false, produktanalyse: false },
    widerrufenAm: null,
  };

  userStore.set('u-consent', { isAdult: true, isVerified: true, einwilligung: grantedConsent });
  userStore.set('u-noconsent', { isAdult: true, isVerified: true, einwilligung: deniedConsent });
  userStore.set('u-missingconsent', { isAdult: true, isVerified: true });
  userStore.set('u-outdatedconsent', { isAdult: true, isVerified: true, einwilligung: outdatedConsent });
  userStore.set('u-revoked', { isAdult: true, isVerified: true, einwilligung: grantedConsent });
  userStore.set('u-dberror', { isAdult: true, isVerified: true, einwilligung: grantedConsent });
  userStore.set('g-consent', { isAdult: true, isVerified: false, einwilligung: grantedConsent });
  userStore.set('g-noconsent', { isAdult: true, isVerified: false, einwilligung: deniedConsent });
  userStore.set('g-limit', { isAdult: true, isVerified: false, einwilligung: grantedConsent });
  userStore.set('u-peer', { isAdult: true, isVerified: true, active: true, isSuspended: false, isBlocked: false });
});

describe('FIND-01 & FIND-02 — Strict API Route Policy & Fail-Closed AI Consent', () => {
  it('allows canonical POST /api/ai-coach with valid ki_auswertung consent and debits daily budget', async () => {
    generateContentMock.mockResolvedValueOnce({ text: JSON.stringify({ text: 'Klarer Tipp', preferences: 'Kaffee' }) });
    const res = await requestApi('/api/ai-coach', ADULT_WITH_CONSENT_TOKEN, {
      method: 'POST',
      body: JSON.stringify({ prompt: 'Wie starte ich ein gutes Gespräch?' }),
    });
    expect(res.status).toBe(200);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(openAiFallbackMock).not.toHaveBeenCalled();
    const day = new Date().toISOString().slice(0, 10);
    expect(docStore.get(`users/u-consent/ai_budget/${day}`)).toMatchObject({ reservedUnits: expect.any(Number) });
  });

  it('rejects /api/ai-coach/, /api/AI-COACH, /API/ai-coach, and /api/translate/ with 404 and zero provider calls', async () => {
    for (const variant of ['/api/ai-coach/', '/api/AI-COACH', '/API/ai-coach']) {
      const resConsent = await requestApi(variant, ADULT_WITH_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Test prompt' }),
      });
      expect(resConsent.status, `${variant} with consent`).toBe(404);

      const resNoConsent = await requestApi(variant, ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Test prompt' }),
      });
      expect(resNoConsent.status, `${variant} without consent`).toBe(404);
    }

    for (const variant of ['/api/translate/', '/api/TRANSLATE']) {
      const res = await requestApi(variant, ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ text: 'Hallo Welt', targetLang: 'en' }),
      });
      expect(res.status, variant).toBe(404);
    }

    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();
    expect(translateTextMock).not.toHaveBeenCalled();
  });

  it('CR-02: rejects uppercase and trailing-slash variants across all mounted sub-routers before handlers execute', async () => {
    docStore.set('chats/ChatMixedCase123', {
      participants: ['u-consent', 'u-peer'],
      gateAntwortenA: 2,
      gateAntwortenB: 2,
    });

    const rejectedSubRouterCases: Array<{ method: string; path: string; token?: string; body?: string }> = [
      { method: 'GET', path: '/api/SYSTEM-HEALTH/' },
      { method: 'GET', path: '/api/SYSTEM-HEALTH' },
      { method: 'GET', path: '/api/system-health/' },
      { method: 'GET', path: '/api/health/' },
      { method: 'GET', path: '/api/HEALTH' },
      { method: 'POST', path: '/api/analytics/track/', body: JSON.stringify({ event: 'x' }) },
      { method: 'POST', path: '/api/ANALYTICS/track', body: JSON.stringify({ event: 'x' }) },
      { method: 'POST', path: '/api/webhooks/STRIPE/', body: JSON.stringify({}) },
      { method: 'POST', path: '/api/webhooks/STRIPE', body: JSON.stringify({}) },
      { method: 'POST', path: '/api/webhooks/stripe/', body: JSON.stringify({}) },
      { method: 'POST', path: '/api/admin/VERIFICATION-DELETION/HOLD/', token: ADULT_WITH_CONSENT_TOKEN, body: JSON.stringify({}) },
      { method: 'POST', path: '/api/admin/verification-deletion/hold/', token: ADULT_WITH_CONSENT_TOKEN, body: JSON.stringify({}) },
      { method: 'GET', path: '/api/CHATS/ChatMixedCase123', token: ADULT_WITH_CONSENT_TOKEN },
      { method: 'GET', path: '/api/chats/ChatMixedCase123/', token: ADULT_WITH_CONSENT_TOKEN },
      { method: 'GET', path: '/api/PARTNER/click/TokenAbC' },
      { method: 'GET', path: '/api/partner/click/TokenAbC/' },
      { method: 'POST', path: '/api/KYC/start', token: ADULT_WITH_CONSENT_TOKEN, body: JSON.stringify({}) },
      { method: 'POST', path: '/api/VERIFICATION/start', token: ADULT_WITH_CONSENT_TOKEN, body: JSON.stringify({}) },
      { method: 'POST', path: '/api/COMPLIANCE/export', token: ADULT_WITH_CONSENT_TOKEN, body: JSON.stringify({}) },
    ];

    for (const c of rejectedSubRouterCases) {
      const res = await requestApi(c.path, c.token, { method: c.method, body: c.body });
      expect(res.status, `${c.method} ${c.path}`).toBe(404);
    }
    // None of the rejected chat sub-router variants ever reached the chat handler
    expect(observedChatIds).toEqual([]);
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();

    // Legitimate canonical lowercase public route continues to work
    const healthRes = await requestApi('/api/health', undefined, { method: 'GET' });
    expect(healthRes.status).toBe(200);
  });

  it('rejects repeated slashes and malformed encoded/traversal paths with 400 and zero provider calls', async () => {
    const malformed = [
      '/api//ai-coach',
      '/api///translate',
      '/api//ai-passgenauigkeit',
      '/api//gate//answer',
      '/api//health',
      '/api/webhooks//stripe',
      '/api/ai-coach%2F',
      '/api/ai-coach%5c',
      '/api/../ai-coach',
      '/api/./ai-coach',
      '/api/%2e%2e/ai-coach',
    ];
    for (const path of malformed) {
      const res = await rawHttpRequest(
        path,
        ADULT_WITH_CONSENT_TOKEN,
        'POST',
        JSON.stringify({ prompt: 'Secret PII user@example.com' }),
      );
      expect(res.status, path).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'malformed_api_path' });
    }
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();
    expect(translateTextMock).not.toHaveBeenCalled();
  });

  it('returns 401 for missing or invalid auth on canonical protected endpoints and 404 on non-canonical variants', async () => {
    for (const path of ['/api/ai-coach', '/api/ai-passgenauigkeit', '/api/check-safety', '/api/translate']) {
      const noAuth = await requestApi(path, undefined, { method: 'POST' });
      expect(noAuth.status, `unauth ${path}`).toBe(401);
      const badAuth = await requestApi(path, 'bad.token.here', { method: 'POST' });
      expect(badAuth.status, `invalid auth ${path}`).toBe(401);
    }
    for (const variant of ['/api/AI-COACH', '/api/ai-coach/', '/api/HEALTH', '/api/health/']) {
      const method = variant.toLowerCase().includes('health') ? 'GET' : 'POST';
      expect((await requestApi(variant, undefined, { method })).status, `unauth ${variant}`).toBe(404);
      expect((await requestApi(variant, 'bad.token.here', { method })).status, `bad auth ${variant}`).toBe(404);
    }
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();
  });

  it('returns 403 einwilligung_fehlt when ki_auswertung is denied or revoked, without invoking AI or logging PII', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const secretBio = 'GeheimeBio-PrivateEmail-alice.secret@example.test';
      const missingCoach = await requestApi('/api/ai-coach', ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ prompt: secretBio }),
      });
      expect(missingCoach.status).toBe(403);
      expect(await missingCoach.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      const missingTranslate = await requestApi('/api/translate', ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ text: secretBio, targetLang: 'en' }),
      });
      expect(missingTranslate.status).toBe(403);
      expect(await missingTranslate.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      const missingSafetyRoute = await requestApi('/api/check-safety', ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ message: secretBio }),
      });
      expect(missingSafetyRoute.status).toBe(403);
      expect(await missingSafetyRoute.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      // Revoke consent for u-revoked via live endpoint, then verify immediate 403 denial
      const revokeRes = await requestApi('/api/einwilligung/widerruf', ADULT_REVOKED_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ zweck: 'ki_auswertung' }),
      });
      expect(revokeRes.status).toBe(200);

      const postRevokeCoach = await requestApi('/api/ai-coach', ADULT_REVOKED_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ prompt: secretBio }),
      });
      expect(postRevokeCoach.status).toBe(403);
      expect(await postRevokeCoach.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      const postRevokePass = await requestApi('/api/ai-passgenauigkeit', ADULT_REVOKED_TOKEN, {
        method: 'POST',
        body: JSON.stringify({
          userInterests: ['Wandern'],
          profiles: [{ id: 'p1', name: 'Alex', bio: secretBio, interests: ['Wandern'] }],
        }),
      });
      expect(postRevokePass.status).toBe(403);
      expect(await postRevokePass.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      expect(generateContentMock).not.toHaveBeenCalled();
      expect(openAiFallbackMock).not.toHaveBeenCalled();
      expect(translateTextMock).not.toHaveBeenCalled();

      const allLogs = [...warnSpy.mock.calls, ...errSpy.mock.calls].flat().map(String).join('\n');
      expect(allLogs).not.toContain(secretBio);
      expect(allLogs).not.toContain('alice.secret@example.test');
      expect(allLogs).not.toContain(ADULT_NO_CONSENT_TOKEN);
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('CR-04C: rejects outdated (version 0) and missing consent with 403, and Firestore consent lookup errors with 503 (0 provider calls)', async () => {
    const passPayload = {
      userInterests: ['Wandern'],
      profiles: [{ id: 'p1', name: 'Alex', bio: 'Liebt Berge', interests: ['Wandern'] }],
    };

    // Outdated consent version (version: 0) -> 403 einwilligung_fehlt
    for (const [path, body] of [
      ['/api/ai-coach', { prompt: 'Test' }],
      ['/api/ai-passgenauigkeit', passPayload],
    ] as const) {
      const outdatedRes = await requestApi(path, ADULT_OUTDATED_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      expect(outdatedRes.status, `outdated ${path}`).toBe(403);
      expect(await outdatedRes.json()).toMatchObject({ code: 'einwilligung_fehlt' });

      // Missing einwilligung field -> 403 einwilligung_fehlt
      const missingRes = await requestApi(path, ADULT_MISSING_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      expect(missingRes.status, `missing ${path}`).toBe(403);
      expect(await missingRes.json()).toMatchObject({ code: 'einwilligung_fehlt' });
    }

    // Firestore consent lookup failure -> fail closed with 503
    failingUserGets.add('u-dberror');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const dbErrCoach = await requestApi('/api/ai-coach', ADULT_DB_ERROR_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Test' }),
      });
      expect(dbErrCoach.status).toBe(503);

      const dbErrPass = await requestApi('/api/ai-passgenauigkeit', ADULT_DB_ERROR_TOKEN, {
        method: 'POST',
        body: JSON.stringify(passPayload),
      });
      expect(dbErrPass.status).toBe(503);
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }

    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();
  });

  it('enforces ki_auswertung consent on POST /api/ai-passgenauigkeit (403 without consent, 200 with consent)', async () => {
    const payload = {
      userInterests: ['Wandern', 'Musik'],
      profiles: [{ id: 'p1', name: 'Alex', bio: 'Liebt Berge', interests: ['Wandern'] }],
    };

    const deniedAdult = await requestApi('/api/ai-passgenauigkeit', ADULT_NO_CONSENT_TOKEN, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    expect(deniedAdult.status).toBe(403);
    expect(await deniedAdult.json()).toMatchObject({ code: 'einwilligung_fehlt' });

    const deniedGuest = await requestApi('/api/ai-passgenauigkeit', GUEST_NO_CONSENT_TOKEN, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    expect(deniedGuest.status).toBe(403);
    expect(await deniedGuest.json()).toMatchObject({ code: 'einwilligung_fehlt' });
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(openAiFallbackMock).not.toHaveBeenCalled();

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({ scores: [{ id: 'p1', score: 88, reason: 'Beide wandern gern.' }] }),
    });
    const allowed = await requestApi('/api/ai-passgenauigkeit', ADULT_WITH_CONSENT_TOKEN, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual([{ id: 'p1', score: 88, reason: 'Beide wandern gern.' }]);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    expect(openAiFallbackMock).not.toHaveBeenCalled();
  });

  it('blocks anonymous guests on restricted endpoints and rejects /api/GATE/ANSWER with 404', async () => {
    const uppercaseGate = await requestApi('/api/GATE/ANSWER', GUEST_WITH_CONSENT_TOKEN, {
      method: 'POST',
      body: JSON.stringify({ chatId: 'c1', antwort: 'Hallo' }),
    });
    expect(uppercaseGate.status).toBe(404);

    for (const restricted of [
      { path: '/api/gate/answer', body: { chatId: 'c1', antwort: 'Hallo' } },
      { path: '/api/contact', body: { targetUid: 'u-peer' } },
      { path: '/api/contact/undo', body: { targetUid: 'u-peer' } },
      { path: '/api/subscription/cancel', body: {} },
      { path: '/api/subscription/withdraw', body: {} },
    ]) {
      const res = await requestApi(restricted.path, GUEST_WITH_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(restricted.body),
      });
      expect(res.status, restricted.path).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'konto_erforderlich' });
    }
    expect(docStore.size).toBe(0);
  });

  it('enforces hourly AI limit across /api/ai-coach and /api/ai-passgenauigkeit without variant bypass', async () => {
    const prevGuestDaily = process.env.AI_GUEST_DAILY_UNITS;
    // Raise daily unit cap solely for this test so the 15/hr hourly limiter is exercised directly.
    process.env.AI_GUEST_DAILY_UNITS = '200000';
    try {
      generateContentMock.mockResolvedValue({
        text: JSON.stringify({ scores: [{ id: 'p1', score: 75, reason: 'Gute Basis.' }] }),
      });
      const payload = {
        userInterests: ['Wandern'],
        profiles: [{ id: 'p1', name: 'Alex', bio: 'Hallo', interests: ['Wandern'] }],
      };

      // Guest hourly AI quota is GAST_KI_GRENZE = 15
      for (let i = 0; i < 15; i += 1) {
        const res = await requestApi('/api/ai-passgenauigkeit', GUEST_LIMIT_TOKEN, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        expect(res.status, `request ${i + 1}`).toBe(200);
      }
      expect(generateContentMock).toHaveBeenCalledTimes(15);

      const sixteenth = await requestApi('/api/ai-passgenauigkeit', GUEST_LIMIT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      expect(sixteenth.status).toBe(429);

      // Neither trailing slash nor uppercase bypasses the exhausted bucket
      expect((await requestApi('/api/ai-passgenauigkeit/', GUEST_LIMIT_TOKEN, { method: 'POST', body: JSON.stringify(payload) })).status).toBe(404);
      expect((await requestApi('/api/AI-PASSGENAUIGKEIT', GUEST_LIMIT_TOKEN, { method: 'POST', body: JSON.stringify(payload) })).status).toBe(404);
      expect((await requestApi('/api/ai-coach', GUEST_LIMIT_TOKEN, { method: 'POST', body: JSON.stringify({ prompt: 'Hi' }) })).status).toBe(429);
      expect(generateContentMock).toHaveBeenCalledTimes(15);
    } finally {
      if (prevGuestDaily === undefined) delete process.env.AI_GUEST_DAILY_UNITS;
      else process.env.AI_GUEST_DAILY_UNITS = prevGuestDaily;
    }
  });

  it('preserves transactional daily AI budget enforcement alongside hourly rate limits', async () => {
    const prevGuestDaily = process.env.AI_GUEST_DAILY_UNITS;
    process.env.AI_GUEST_DAILY_UNITS = '4000';
    try {
      generateContentMock.mockResolvedValue({
        text: JSON.stringify({ scores: [{ id: 'p1', score: 75, reason: 'Gute Basis.' }] }),
      });
      const payload = {
        userInterests: ['Wandern'],
        profiles: [{ id: 'p1', name: 'Alex', bio: 'Hallo', interests: ['Wandern'] }],
      };

      const first = await requestApi('/api/ai-passgenauigkeit', GUEST_WITH_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      expect(first.status).toBe(200);
      expect(generateContentMock).toHaveBeenCalledTimes(1);

      // Second request exceeds 4000 daily units -> fails closed via AiBudgetError without invoking provider
      const second = await requestApi('/api/ai-passgenauigkeit', GUEST_WITH_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      expect(second.status).toBe(503);
      expect(await second.json()).toMatchObject({ code: 'ki_kontingent' });
      expect(generateContentMock).toHaveBeenCalledTimes(1);
    } finally {
      if (prevGuestDaily === undefined) delete process.env.AI_GUEST_DAILY_UNITS;
      else process.env.AI_GUEST_DAILY_UNITS = prevGuestDaily;
    }
  });

  it('CR-01: default-denies external Mandatory Safety AI (Gemini + OpenAI) with 503 before message write regardless of keys, fallback, env flags, or optional consent', async () => {
    docStore.set('chats/ChatOpenNoConsent', {
      participants: ['u-noconsent', 'u-peer'],
      gateAntwortenA: 2,
      gateAntwortenB: 2,
    });
    docStore.set('chats/ChatOpenWithConsent', {
      participants: ['u-consent', 'u-peer'],
      gateAntwortenA: 2,
      gateAntwortenB: 2,
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Scenario 1: No legal approval, GEMINI_API_KEY present, non-consenting user -> 503, 0 Gemini, 0 OpenAI, 0 message writes
      const beforeNoConsentUser = { ...userStore.get('u-noconsent') };
      const resGeminiOnly = await requestApi('/api/messages/send', ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ chatId: 'ChatOpenNoConsent', text: 'Private Nachricht ohne Einwilligung' }),
      });
      expect(resGeminiOnly.status).toBe(503);
      expect(await resGeminiOnly.json()).toMatchObject({ code: 'safety_screening_unavailable' });

      // Scenario 2: OpenAI fallback enabled + both providers available + env flag set -> STILL 503, 0 external calls
      process.env.LLM_FALLBACK_ENABLED = 'true';
      process.env.OPENAI_API_KEY = 'sk-test-must-never-be-called';
      process.env.OPENAI_FALLBACK_MODEL = 'gpt-4o-mini';
      process.env.MANDATORY_SAFETY_AI_LEGAL_APPROVED = 'true';

      const resBothProviders = await requestApi('/api/messages/send', ADULT_NO_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ chatId: 'ChatOpenNoConsent', text: 'Private Nachricht mit Fallback aktiv' }),
      });
      expect(resBothProviders.status).toBe(503);
      expect(await resBothProviders.json()).toMatchObject({ code: 'safety_screening_unavailable' });

      // Scenario 3: Optional ki_auswertung consent granted -> must NOT authorize mandatory external Safety AI
      const resOptionalConsent = await requestApi('/api/messages/send', ADULT_WITH_CONSENT_TOKEN, {
        method: 'POST',
        body: JSON.stringify({ chatId: 'ChatOpenWithConsent', text: 'Nachricht mit optionaler KI-Einwilligung' }),
      });
      expect(resOptionalConsent.status).toBe(503);
      expect(await resOptionalConsent.json()).toMatchObject({ code: 'safety_screening_unavailable' });

      expect(generateContentMock).not.toHaveBeenCalled();
      expect(openAiFallbackMock).not.toHaveBeenCalled();

      // Zero message documents written to either chat; zero budget reserved; zero account mutation
      const writtenMessages = [...docStore.keys()].filter((k) => k.includes('/messages/'));
      expect(writtenMessages).toEqual([]);
      const day = new Date().toISOString().slice(0, 10);
      expect(docStore.get(`users/u-noconsent/ai_budget/safety_${day}`)).toBeUndefined();
      expect(docStore.get(`users/u-consent/ai_budget/safety_${day}`)).toBeUndefined();
      expect(userStore.get('u-noconsent')).toEqual(beforeNoConsentUser);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('preserves dynamic route parameter casing and query strings without breaking legitimate routes', async () => {
    docStore.set('chats/ChatMixedCase123', {
      participants: ['u-consent', 'u-peer'],
      gateAntwortenA: 2,
      gateAntwortenB: 2,
    });
    const res = await requestApi('/api/chats/ChatMixedCase123?view=FullDetail&Sort=Asc', ADULT_WITH_CONSENT_TOKEN, {
      method: 'GET',
    });
    expect(res.status).toBe(200);
    expect(observedChatIds).toContain('ChatMixedCase123');
  });

  it('RR-05: enforces early path hygiene (400 malformed, 404 uppercase/trailing-slash) on /internal/* and /vertraege/* while preserving canonical routes', async () => {
    const malformedProtected = [
      { method: 'POST', path: '/internal//compliance/drain' },
      { method: 'POST', path: '/internal/kyc//reconcile' },
      { method: 'POST', path: '/internal/verification/object-finalized%2F' },
      { method: 'POST', path: '/internal/compliance/drain%5c' },
      { method: 'POST', path: '/internal/compliance/drain%00' },
      { method: 'POST', path: '/internal/../compliance/drain' },
      { method: 'POST', path: '/internal/%2e%2e/kyc/reconcile' },
      { method: 'GET', path: '/vertraege//kuendigen' },
      { method: 'GET', path: '/vertraege/kuendigen%2f' },
      { method: 'GET', path: '/vertraege/kuendigen%5C' },
      { method: 'GET', path: '/vertraege/../kuendigen' },
      { method: 'GET', path: '/vertraege/./kuendigen' },
    ];
    for (const c of malformedProtected) {
      const res = await rawHttpRequest(c.path, undefined, c.method);
      expect(res.status, `malformed ${c.method} ${c.path}`).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'malformed_api_path' });
    }

    const nonCanonicalProtected = [
      { method: 'POST', path: '/INTERNAL/compliance/drain' },
      { method: 'POST', path: '/internal/COMPLIANCE/drain' },
      { method: 'POST', path: '/internal/compliance/DRAIN' },
      { method: 'POST', path: '/internal/compliance/drain/' },
      { method: 'POST', path: '/internal/kyc/RECONCILE' },
      { method: 'POST', path: '/internal/kyc/reconcile/' },
      { method: 'POST', path: '/internal/verification/OBJECT-FINALIZED' },
      { method: 'POST', path: '/internal/verification/object-finalized/' },
      { method: 'GET', path: '/VERTRAEGE/kuendigen' },
      { method: 'GET', path: '/vertraege/KUENDIGEN' },
      { method: 'GET', path: '/vertraege/kuendigen/' },
      { method: 'POST', path: '/vertraege/ERKLAERUNG' },
      { method: 'POST', path: '/vertraege/erklaerung/' },
    ];
    for (const c of nonCanonicalProtected) {
      const res = await requestApi(c.path, undefined, { method: c.method });
      expect(res.status, `non-canonical ${c.method} ${c.path}`).toBe(404);
    }

    // Canonical /vertraege and /internal routes continue reaching their mounted routers
    const canonicalContract = await requestApi('/vertraege/kuendigen?lang=de', undefined, { method: 'GET' });
    expect(canonicalContract.status).toBe(200);

    // Canonical /internal/compliance/drain reaches the HMAC auth check (401, not 400/404)
    const canonicalDrain = await requestApi('/internal/compliance/drain', undefined, {
      method: 'POST',
      body: JSON.stringify({ timestamp: Date.now() }),
    });
    expect(canonicalDrain.status).toBe(401);

    // Canonical /internal/verification/object-finalized reaches the raw-body HMAC check (401, not 400/404)
    const canonicalVerifyObj = await requestApi('/internal/verification/object-finalized', undefined, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(canonicalVerifyObj.status).toBe(401);
  });

  it('P0 / BLOCKER-1 (NODE_ENV=test): isolates unmatched GET/HEAD under /api, /internal, and /vertraege from Vite SPA fallback while serving accessible JS-free /vertraege index', async () => {
    const assertNonHtml = (res: Response, body: string, label: string) => {
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      expect(contentType, `${label} must not return text/html`).not.toContain('text/html');
      expect(body, `${label} must never return SPA index.html`).not.toContain('id="root"');
    };

    // Unmatched /api paths (authenticated -> 404 JSON; unauthenticated -> 401 JSON)
    for (const apiPath of ['/api', '/api/unknown', '/api/unknown/nested']) {
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await requestApi(apiPath, ADULT_WITH_CONSENT_TOKEN, { method });
        const body = await res.text();
        expect(res.status, `${method} ${apiPath} (auth)`).toBe(404);
        assertNonHtml(res, body, `${method} ${apiPath} (auth)`);
        if (method === 'GET') {
          expect(JSON.parse(body)).toMatchObject({ error: 'Unknown API endpoint' });
        } else {
          expect(body).toBe('');
        }
      }
    }
    for (const method of ['GET', 'HEAD'] as const) {
      const res = await requestApi('/api/unknown', undefined, { method });
      const body = await res.text();
      expect(res.status, `${method} /api/unknown (unauth)`).toBe(401);
      assertNonHtml(res, body, `${method} /api/unknown (unauth)`);
    }

    // Unmatched /internal paths (root, unknown, nested, and wrong-method GET/HEAD on POST endpoints)
    const unmatchedInternalPaths = [
      '/internal',
      '/internal/unknown',
      '/internal/unknown/nested',
      '/internal/compliance/drain',
      '/internal/kyc/reconcile',
      '/internal/verification/object-finalized',
    ];
    for (const internalPath of unmatchedInternalPaths) {
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await requestApi(internalPath, undefined, { method });
        const body = await res.text();
        expect(res.status, `${method} ${internalPath}`).toBe(404);
        assertNonHtml(res, body, `${method} ${internalPath}`);
        expect(res.headers.get('cache-control')).toContain('no-store');
        expect(res.headers.get('x-robots-tag')).toContain('noindex');
        if (method === 'GET') {
          expect(JSON.parse(body)).toMatchObject({ error: 'Unknown internal endpoint' });
        } else {
          expect(body).toBe('');
        }
      }
    }

    // Valid POST /internal endpoints retain their existing HMAC/job authentication (401, not 404)
    for (const validInternalPost of ['/internal/compliance/drain', '/internal/kyc/reconcile', '/internal/verification/object-finalized']) {
      const res = await requestApi(validInternalPost, undefined, { method: 'POST', body: JSON.stringify({}) });
      expect(res.status, `POST ${validInternalPost}`).toBe(401);
    }

    // New server-rendered, JavaScript-free, accessible GET/HEAD /vertraege contract index
    const indexDe = await requestApi('/vertraege', undefined, { method: 'GET' });
    const indexDeHtml = await indexDe.text();
    expect(indexDe.status).toBe(200);
    expect(indexDe.headers.get('content-type')?.toLowerCase()).toContain('text/html');
    expect(indexDe.headers.get('cache-control')).toContain('no-store');
    expect(indexDe.headers.get('referrer-policy')).toBe('no-referrer');
    expect(indexDe.headers.get('x-robots-tag')).toContain('noindex');
    expect(indexDeHtml).toContain('<!doctype html>');
    expect(indexDeHtml).toContain('<html lang="de">');
    expect(indexDeHtml).toContain('<link rel="stylesheet" href="/contracts.css">');
    expect(indexDeHtml).toContain('<main><h1>');
    expect(indexDeHtml).toContain('<nav aria-label="');
    expect(indexDeHtml).toContain('href="/vertraege/kuendigen?lang=de"');
    expect(indexDeHtml).toContain('href="/vertraege/widerrufen?lang=de"');
    expect(indexDeHtml.toLowerCase()).not.toContain('<script');
    expect(indexDeHtml).not.toContain('id="root"');

    const indexEn = await requestApi('/vertraege?lang=en', undefined, { method: 'GET' });
    const indexEnHtml = await indexEn.text();
    expect(indexEn.status).toBe(200);
    expect(indexEnHtml).toContain('<html lang="en">');
    expect(indexEnHtml).toContain('href="/vertraege/kuendigen?lang=en"');
    expect(indexEnHtml).toContain('href="/vertraege/widerrufen?lang=en"');
    expect(indexEnHtml.toLowerCase()).not.toContain('<script');

    for (const headPath of ['/vertraege', '/vertraege?lang=en']) {
      const headRes = await requestApi(headPath, undefined, { method: 'HEAD' });
      expect(headRes.status, `HEAD ${headPath}`).toBe(200);
      expect(headRes.headers.get('content-type')?.toLowerCase()).toContain('text/html');
      expect(headRes.headers.get('cache-control')).toContain('no-store');
      expect(headRes.headers.get('x-robots-tag')).toContain('noindex');
      expect(await headRes.text()).toBe('');
    }

    // Valid existing /vertraege routes remain functional
    for (const validContractPath of ['/vertraege/kuendigen?lang=de', '/vertraege/widerrufen?lang=en']) {
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await requestApi(validContractPath, undefined, { method });
        expect(res.status, `${method} ${validContractPath}`).toBe(200);
        expect(res.headers.get('content-type')?.toLowerCase()).toContain('text/html');
        if (method === 'GET') {
          const html = await res.text();
          expect(html.toLowerCase()).not.toContain('<script');
        } else {
          expect(await res.text()).toBe('');
        }
      }
    }
    const invalidContractPost = await requestApi('/vertraege/erklaerung', undefined, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'language=de',
    });
    expect(invalidContractPost.status).toBe(400);

    // Unmatched /vertraege paths (single-segment and nested) return non-HTML 404, never SPA index.html
    for (const unmatchedContractPath of ['/vertraege/unknown', '/vertraege/unknown/nested', '/vertraege/kuendigen/extra']) {
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await requestApi(unmatchedContractPath, undefined, { method });
        const body = await res.text();
        expect(res.status, `${method} ${unmatchedContractPath}`).toBe(404);
        assertNonHtml(res, body, `${method} ${unmatchedContractPath}`);
        expect(res.headers.get('cache-control')).toContain('no-store');
        expect(res.headers.get('x-robots-tag')).toContain('noindex');
        if (method === 'HEAD') {
          expect(body).toBe('');
        }
      }
    }

    // Normal SPA routes remain functional through Vite middleware in dev/test mode
    for (const spaPath of ['/', '/chats']) {
      const spaRes = await requestApi(spaPath, undefined, { method: 'GET' });
      const spaHtml = await spaRes.text();
      expect(spaRes.status, `GET ${spaPath}`).toBe(200);
      expect(spaRes.headers.get('content-type')?.toLowerCase()).toContain('text/html');
      expect(spaHtml).toContain('id="root"');
    }
  });

  it('P0 / BLOCKER-1 (NODE_ENV=production): isolates unmatched GET/HEAD under /api, /internal, and /vertraege from Express 5 SPA catch-all while serving SPA index.html for normal routes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klar-p0-prod-'));
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    const spaMarker = 'KLAR_PROD_SPA_FALLBACK_MARKER';
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Klar SPA</title></head><body><div id="root">${spaMarker}</div></body></html>`,
      'utf8',
    );

    const prevNodeEnv = process.env.NODE_ENV;
    let prodServer: Server | undefined;
    try {
      process.env.NODE_ENV = 'production';
      const { baueApp } = await import('../server');
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
      let prodApp: Awaited<ReturnType<typeof baueApp>>;
      try {
        prodApp = await baueApp();
      } finally {
        cwdSpy.mockRestore();
      }

      const listeningServer = prodApp.listen(0, '127.0.0.1');
      prodServer = listeningServer;
      await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
      const prodPort = (listeningServer.address() as AddressInfo).port;
      const prodBaseUrl = `http://127.0.0.1:${prodPort}`;

      const requestProd = (pathWithQuery: string, token?: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (token) headers.set('authorization', `Bearer ${token}`);
        if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
        return fetch(`${prodBaseUrl}${pathWithQuery}`, { ...init, headers });
      };

      const assertNoProdSpa = (res: Response, body: string, label: string) => {
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        expect(contentType, `${label} must not return text/html`).not.toContain('text/html');
        expect(body, `${label} must never return production SPA index.html`).not.toContain(spaMarker);
      };

      // Unmatched /api paths (authenticated -> 404 JSON; unauthenticated -> 401 JSON)
      for (const apiPath of ['/api', '/api/unknown', '/api/unknown/nested']) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await requestProd(apiPath, ADULT_WITH_CONSENT_TOKEN, { method });
          const body = await res.text();
          expect(res.status, `prod ${method} ${apiPath} (auth)`).toBe(404);
          assertNoProdSpa(res, body, `prod ${method} ${apiPath} (auth)`);
          if (method === 'HEAD') expect(body).toBe('');
        }
      }
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await requestProd('/api/unknown', undefined, { method });
        const body = await res.text();
        expect(res.status, `prod ${method} /api/unknown (unauth)`).toBe(401);
        assertNoProdSpa(res, body, `prod ${method} /api/unknown (unauth)`);
      }

      // Unmatched /internal paths (root, unknown, nested, and wrong-method GET/HEAD)
      for (const internalPath of [
        '/internal',
        '/internal/unknown',
        '/internal/unknown/nested',
        '/internal/compliance/drain',
        '/internal/kyc/reconcile',
        '/internal/verification/object-finalized',
      ]) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await requestProd(internalPath, undefined, { method });
          const body = await res.text();
          expect(res.status, `prod ${method} ${internalPath}`).toBe(404);
          assertNoProdSpa(res, body, `prod ${method} ${internalPath}`);
          expect(res.headers.get('cache-control')).toContain('no-store');
          expect(res.headers.get('x-robots-tag')).toContain('noindex');
          if (method === 'GET') {
            expect(JSON.parse(body)).toMatchObject({ error: 'Unknown internal endpoint' });
          } else {
            expect(body).toBe('');
          }
        }
      }

      // Valid POST /internal routes keep their auth behavior in production mode
      for (const validInternalPost of ['/internal/compliance/drain', '/internal/kyc/reconcile', '/internal/verification/object-finalized']) {
        const res = await requestProd(validInternalPost, undefined, { method: 'POST', body: JSON.stringify({}) });
        expect(res.status, `prod POST ${validInternalPost}`).toBe(401);
      }

      // Server-rendered JS-free /vertraege index & valid /vertraege action routes in production mode
      const prodIndex = await requestProd('/vertraege', undefined, { method: 'GET' });
      const prodIndexHtml = await prodIndex.text();
      expect(prodIndex.status).toBe(200);
      expect(prodIndex.headers.get('content-type')?.toLowerCase()).toContain('text/html');
      expect(prodIndex.headers.get('cache-control')).toContain('no-store');
      expect(prodIndex.headers.get('x-robots-tag')).toContain('noindex');
      expect(prodIndexHtml).toContain('<main><h1>');
      expect(prodIndexHtml).toContain('href="/vertraege/kuendigen?lang=de"');
      expect(prodIndexHtml).toContain('href="/vertraege/widerrufen?lang=de"');
      expect(prodIndexHtml.toLowerCase()).not.toContain('<script');
      expect(prodIndexHtml).not.toContain(spaMarker);

      const prodIndexHead = await requestProd('/vertraege', undefined, { method: 'HEAD' });
      expect(prodIndexHead.status).toBe(200);
      expect(prodIndexHead.headers.get('content-type')?.toLowerCase()).toContain('text/html');
      expect(await prodIndexHead.text()).toBe('');

      for (const validContractPath of ['/vertraege/kuendigen?lang=de', '/vertraege/widerrufen?lang=en']) {
        const res = await requestProd(validContractPath, undefined, { method: 'GET' });
        const html = await res.text();
        expect(res.status, `prod GET ${validContractPath}`).toBe(200);
        expect(html).not.toContain(spaMarker);
      }

      // Unmatched /vertraege paths never fall through to production SPA index.html
      for (const unmatchedContractPath of ['/vertraege/unknown', '/vertraege/unknown/nested', '/vertraege/kuendigen/extra']) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await requestProd(unmatchedContractPath, undefined, { method });
          const body = await res.text();
          expect(res.status, `prod ${method} ${unmatchedContractPath}`).toBe(404);
          assertNoProdSpa(res, body, `prod ${method} ${unmatchedContractPath}`);
          expect(res.headers.get('cache-control')).toContain('no-store');
          expect(res.headers.get('x-robots-tag')).toContain('noindex');
          if (method === 'HEAD') expect(body).toBe('');
        }
      }

      // Normal SPA routes still receive production index.html with no-store
      for (const spaPath of ['/', '/chats', '/unmatched-spa-route']) {
        const spaRes = await requestProd(spaPath, undefined, { method: 'GET' });
        const spaHtml = await spaRes.text();
        expect(spaRes.status, `prod GET ${spaPath}`).toBe(200);
        expect(spaRes.headers.get('content-type')?.toLowerCase()).toContain('text/html');
        expect(spaRes.headers.get('cache-control')).toContain('no-store');
        expect(spaHtml).toContain(spaMarker);
      }
      const spaHead = await requestProd('/chats', undefined, { method: 'HEAD' });
      expect(spaHead.status).toBe(200);
      expect(spaHead.headers.get('content-type')?.toLowerCase()).toContain('text/html');
      expect(await spaHead.text()).toBe('');
    } finally {
      const serverToClose = prodServer;
      if (serverToClose) {
        await new Promise<void>((resolve, reject) => serverToClose.close((err) => (err ? reject(err) : resolve())));
      }
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
