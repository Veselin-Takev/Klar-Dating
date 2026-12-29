// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getDb, getServerFirebaseApp } from '../src/server/db';

const enabled = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST);
if (process.env.CI === 'true' && !enabled) {
  throw new Error('CI privileged authorization evidence requires Auth and Firestore emulators');
}
const PRIVILEGED_COLLECTIONS = ['partner_campaigns', 'verificationDeletionFences', 'verificationDeletionAttempts', 'verificationDeletionWriterIntents'] as const;
interface EmuAccount { uid: string; email: string; password: string; idToken: string; }
const createdUids: string[] = [];
let server: Server | undefined;
let baseUrl = '';

function expectNoPrivilegedAccess(dbSpy: ReturnType<typeof vi.spyOn>) {
  for (const name of PRIVILEGED_COLLECTIONS) expect(dbSpy).not.toHaveBeenCalledWith(name);
}
async function createAccount(): Promise<EmuAccount> {
  const email = `rbac-${randomUUID()}@example.test`; const password = 'emulator-only-password-123!';
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  expect(res.status).toBe(200);
  const data = await res.json() as { localId: string; idToken: string };
  createdUids.push(data.localId);
  await getDb().doc(`users/${data.localId}`).set({ isAdult: true, active: true, isSuspended: false, isBlocked: false });
  return { uid: data.localId, email, password, idToken: data.idToken };
}
async function signIn(account: EmuAccount): Promise<string> {
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password, returnSecureToken: true }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { idToken: string }).idToken;
}
function authReq(routePath: string, token?: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  return fetch(`${baseUrl}${routePath}`, { ...init, headers });
}

beforeAll(async () => {
  if (!enabled) return;
  for (const host of [process.env.FIREBASE_AUTH_EMULATOR_HOST, process.env.FIRESTORE_EMULATOR_HOST]) {
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host ?? '')) throw new Error('Local emulators required');
  }
  process.env.KLAR_NICHT_STARTEN = '1';
  const { baueApp } = await import('../server');
  const httpServer = (await baueApp()).listen(0, '127.0.0.1');
  server = httpServer;
  await new Promise<void>(resolve => httpServer.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}, 30_000);

afterAll(async () => {
  const httpServer = server;
  if (httpServer) await new Promise<void>((res, rej) => httpServer.close(err => err ? rej(err) : res()));
  if (!enabled) return;
  const auth = getAuth(getServerFirebaseApp()); const db = getDb();
  for (const uid of createdUids) {
    await Promise.all([db.doc(`users/${uid}`).delete().catch(() => undefined), db.doc(`account_deletions/${uid}`).delete().catch(() => undefined), auth.deleteUser(uid).catch(() => undefined)]);
  }
}, 30_000);

describe.runIf(enabled)('privileged RBAC claim freshness over baueApp() and Firebase Auth emulator', () => {
  it('rejects missing and invalid bearer tokens with 401 and no privileged side effects', async () => {
    const dbSpy = vi.spyOn(getFirestore(), 'collection');
    try {
      expect((await authReq('/api/admin/build-info')).status).toBe(401);
      expect((await authReq('/api/admin/partners', 'not-a-valid-jwt')).status).toBe(401);
      expect((await authReq('/api/admin/compliance/audit-logs')).status).toBe(401);
      expectNoPrivilegedAccess(dbSpy);
    } finally { dbSpy.mockRestore(); }
  });
  it('rejects non-admin and spoofed role/admin fields across body, query, and headers with 403', async () => {
    const account = await createAccount(); const dbSpy = vi.spyOn(getFirestore(), 'collection');
    try {
      const h = { 'content-type': 'application/json', 'x-role': 'super_admin', 'x-admin': 'true', 'x-is-admin': 'true' };
      expect((await authReq('/api/admin/build-info?role=admin&roles=super_admin&admin=true&isAdmin=true', account.idToken, { headers: h })).status).toBe(403);
      expect((await authReq('/api/system-health?role=moderator&admin=true', account.idToken, { headers: h })).status).toBe(403);
      expect((await authReq('/api/admin/compliance/audit-logs?role=admin&admin=true', account.idToken, { headers: h })).status).toBe(403);
      expect((await authReq('/api/admin/partners?role=admin&admin=true&isAdmin=true', account.idToken, { method: 'POST', headers: h, body: JSON.stringify({ role: 'super_admin', roles: ['admin'], admin: true, isAdmin: true }) })).status).toBe(403);
      expect((await authReq('/api/admin/verification-deletion/hold?role=super_admin&admin=true&isAdmin=true', account.idToken, { method: 'POST', headers: h, body: JSON.stringify({ objectKey: 'a'.repeat(64), holdField: 'moderationHoldActive', requestId: 'rbac-spoof-req-1' }) })).status).toBe(403);
      expectNoPrivilegedAccess(dbSpy);
    } finally { dbSpy.mockRestore(); }
  });
  it('enforces claim removal without revocation (403), with revocation (401), and after re-login (403)', async () => {
    const auth = getAuth(getServerFirebaseApp()); const account = await createAccount();
    await auth.setCustomUserClaims(account.uid, { admin: true });
    const staleToken = await signIn(account);
    expect((await authReq('/api/admin/build-info', staleToken)).status).toBe(200);
    expect((await authReq('/api/admin/partners', staleToken)).status).toBe(200);
    await auth.setCustomUserClaims(account.uid, {});
    const dbSpy = vi.spyOn(getFirestore(), 'collection');
    try {
      expect((await authReq('/api/admin/build-info', staleToken)).status).toBe(403);
      expect((await authReq('/api/admin/partners', staleToken)).status).toBe(403);
      expectNoPrivilegedAccess(dbSpy);
    } finally { dbSpy.mockRestore(); }
    // Firebase auth_time/revocation comparison has second precision. Cross the
    // issued token's second boundary, rather than relying on an arbitrary sleep.
    const tokenClaims = await auth.verifyIdToken(staleToken, true);
    const remainingMs = (tokenClaims.auth_time + 1) * 1000 - Date.now();
    if (remainingMs >= 0) {
      await new Promise(resolve => setTimeout(resolve, remainingMs + 25));
    }
    await auth.revokeRefreshTokens(account.uid);
    expect((await auth.getUser(account.uid)).tokensValidAfterTime).toBeTruthy();
    expect((await authReq('/api/admin/build-info', staleToken)).status).toBe(401);
    const freshToken = await signIn(account);
    expect((await authReq('/api/admin/build-info', freshToken)).status).toBe(403);
    expect((await authReq('/api/admin/partners', freshToken)).status).toBe(403);
  });
  it('keeps strict partner admin (admin:true) separate from role:admin', async () => {
    const auth = getAuth(getServerFirebaseApp()); const account = await createAccount();
    await auth.setCustomUserClaims(account.uid, { role: 'admin', roles: ['admin'] });
    const token = await signIn(account);
    expect((await authReq('/api/admin/build-info', token)).status).toBe(200);
    expect((await authReq('/api/admin/partners', token)).status).toBe(403);
  });
  it('enforces hold-field separation and keeps accountErasureActive internal-only', async () => {
    const auth = getAuth(getServerFirebaseApp()); const account = await createAccount();
    await auth.setCustomUserClaims(account.uid, { moderator: true });
    const modToken = await signIn(account); const dbSpy = vi.spyOn(getFirestore(), 'collection');
    try {
      expect((await authReq('/api/admin/verification-deletion/hold', modToken, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ objectKey: 'b'.repeat(64), holdField: 'legalHoldActive', requestId: 'rbac-hold-sep-1' }) })).status).toBe(403);
      await auth.setCustomUserClaims(account.uid, { super_admin: true });
      const superToken = await signIn(account);
      expect((await authReq('/api/admin/verification-deletion/hold', superToken, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ objectKey: 'b'.repeat(64), holdField: 'accountErasureActive', requestId: 'rbac-hold-sep-2' }) })).status).toBe(403);
      expectNoPrivilegedAccess(dbSpy);
    } finally { dbSpy.mockRestore(); }
  });
  it('serves GET /api/admin/audit-logs for fresh privileged claims and denies stale token after claim removal without revocation', async () => {
    const auth = getAuth(getServerFirebaseApp());
    const db = getDb();
    const auditId = `pr-a1-audit-${randomUUID()}`;
    await db.collection('audit_logs').doc(auditId).create({
      schemaVersion: 1,
      type: 'rbac.audit.read.test',
      actorPseudonym: 'a'.repeat(64),
      timestamp: new Date(),
      metadata: {},
    });
    try {
      const account = await createAccount();
      await auth.setCustomUserClaims(account.uid, { admin: true });
      const staleToken = await signIn(account);

      const allowedRes = await authReq('/api/admin/audit-logs', staleToken);
      expect(allowedRes.status).toBe(200);
      const allowedBody = await allowedRes.json() as { logs: Array<{ id: string; type: string }> };
      expect(allowedBody.logs.some(entry => entry.id === auditId && entry.type === 'rbac.audit.read.test')).toBe(true);

      await auth.setCustomUserClaims(account.uid, {});
      // Prove the previously issued token itself is still valid, unrevoked, and carries stale admin:true.
      const stillValidToken = await auth.verifyIdToken(staleToken, true);
      expect(stillValidToken.admin).toBe(true);

      const dbSpy = vi.spyOn(getFirestore(), 'collection');
      try {
        const deniedRes = await authReq('/api/admin/audit-logs', staleToken);
        expect(deniedRes.status).toBe(403);
        expect(await deniedRes.text()).not.toContain(auditId);
        expect(dbSpy).not.toHaveBeenCalledWith('audit_logs');
      } finally {
        dbSpy.mockRestore();
      }
    } finally {
      await db.collection('audit_logs').doc(auditId).delete().catch(() => undefined);
    }
  });
  it('fails closed with 503 on Auth SDK outage without leaking error details', async () => {
    const auth = getAuth(getServerFirebaseApp()); const account = await createAccount();
    await auth.setCustomUserClaims(account.uid, { admin: true });
    const adminToken = await signIn(account);
    const spy = vi.spyOn(auth, 'getUser').mockRejectedValueOnce(new Error('simulated-auth-outage'));
    try {
      const res = await authReq('/api/admin/build-info', adminToken);
      expect(res.status).toBe(503); expect(await res.text()).not.toContain('simulated-auth-outage');
    } finally { spy.mockRestore(); }
  });
});
