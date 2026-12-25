// @vitest-environment node
import type { Request, Response } from 'express';
import { AuthErrorCode, FirebaseAuthError } from 'firebase-admin/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(), getUser: vi.fn(), getServerFirebaseApp: vi.fn(), logSafeFailure: vi.fn(),
}));
vi.mock('firebase-admin/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase-admin/auth')>()),
  getAuth: mocks.getAuth,
}));
vi.mock('../src/server/db', () => ({ getServerFirebaseApp: mocks.getServerFirebaseApp }));
vi.mock('../src/server/safeErrorLog', () => ({ logSafeFailure: mocks.logSafeFailure }));

import { authorizeFreshRole, requireRole, requireStrictAdminClaim } from '../src/server/authorization';
type AuthErrorCodeValue = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

function createFirebaseAuthError(...codes: AuthErrorCodeValue[]): FirebaseAuthError {
  const error = Object.create(FirebaseAuthError.prototype) as FirebaseAuthError;
  Object.defineProperty(error, 'hasCode', {
    value: (candidate: AuthErrorCodeValue) => codes.includes(candidate),
  });
  return error;
}

const makeReq = (user?: Record<string, unknown>) => ({ user } as unknown as Request);
function makeRes() {
  let statusCode = 200; let body: unknown; let doneFn!: () => void;
  const done = new Promise<void>(r => { doneFn = r; });
  interface MockRes { headersSent: boolean; status(code: number): MockRes; json(payload: unknown): MockRes; }
  const mockRes: MockRes = {
    headersSent: false,
    status(code: number) { statusCode = code; return mockRes; },
    json(payload: unknown) { body = payload; mockRes.headersSent = true; doneFn(); return mockRes; },
  };
  const res = mockRes as unknown as Response;
  return { res, getStatus: () => statusCode, getBody: () => body, done, finish: doneFn };
}
async function runMw(handler: ReturnType<typeof requireRole>, req: Request) {
  const s = makeRes(); let nextCalled = false; let nextErr: unknown;
  handler(req, s.res, (err?: unknown) => { if (err !== undefined) nextErr = err; else nextCalled = true; s.finish(); });
  await s.done;
  return { status: s.getStatus(), body: s.getBody(), nextCalled, nextErr };
}

beforeEach(() => {
  mocks.getAuth.mockReset(); mocks.getUser.mockReset(); mocks.logSafeFailure.mockReset();
  mocks.getServerFirebaseApp.mockReset().mockReturnValue({ name: '[DEFAULT]' });
  mocks.getAuth.mockReturnValue({ getUser: mocks.getUser });
});

describe('fresh server-side authorization', () => {
  it('returns 401 without Auth lookup when uid is missing or blank', async () => {
    for (const u of [undefined, { uid: '' }, { uid: '   ' }]) {
      const r = await runMw(requireRole('admin'), makeReq(u));
      expect(r.status).toBe(401); expect(r.nextCalled).toBe(false); expect(r.nextErr).toBeUndefined();
    }
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('returns 401 when the authoritative user record is disabled', async () => {
    mocks.getUser.mockResolvedValue({ uid: 'u-1', disabled: true, customClaims: { admin: true } });
    const r = await runMw(requireRole('admin'), makeReq({ uid: 'u-1', admin: true }));
    expect(r.status).toBe(401); expect(r.nextCalled).toBe(false);
  });
  it.each([AuthErrorCode.USER_NOT_FOUND, AuthErrorCode.USER_DISABLED])('maps %j from getUser to 401', async code => {
    mocks.getUser.mockRejectedValue(createFirebaseAuthError(code));
    const r = await runMw(requireRole('admin'), makeReq({ uid: 'u-1', admin: true }));
    expect(r.status).toBe(401); expect(r.nextCalled).toBe(false);
  });
  it('rejects stale token claims removed in Firebase Auth (403)', async () => {
    mocks.getUser.mockResolvedValue({ uid: 'u-1', disabled: false, customClaims: {} });
    const r = await runMw(requireRole('admin'), makeReq({ uid: 'u-1', admin: true, role: 'super_admin', roles: ['admin'] }));
    expect(r.status).toBe(403); expect(r.nextCalled).toBe(false);
  });
  it('allows access for fresh role or super_admin claims', async () => {
    mocks.getUser.mockResolvedValueOnce({ uid: 'u-m', disabled: false, customClaims: { role: 'moderator' } });
    expect((await runMw(requireRole('moderator', 'admin'), makeReq({ uid: 'u-m' }))).nextCalled).toBe(true);
    mocks.getUser.mockResolvedValueOnce({ uid: 'u-s', disabled: false, customClaims: { super_admin: true } });
    expect((await runMw(requireRole('admin'), makeReq({ uid: 'u-s' }))).nextCalled).toBe(true);
  });
  it('ignores unknown role strings and prototype keys', async () => {
    mocks.getUser.mockResolvedValue({ uid: 'u-1', disabled: false, customClaims: { role: 'toString', roles: ['__proto__', 'constructor', 'nope'] } });
    const r = await runMw(requireRole('admin'), makeReq({ uid: 'u-1' }));
    expect(r.status).toBe(403); expect(r.nextCalled).toBe(false);
  });
  it('fails closed with 503 on Auth SDK or app errors without trusting req.user', async () => {
    mocks.getUser.mockRejectedValueOnce(new Error('sensitive-backend-stack-detail'));
    const a = await runMw(requireRole('admin'), makeReq({ uid: 'u-1', admin: true }));
    expect(a.status).toBe(503); expect(a.nextCalled).toBe(false);
    expect(JSON.stringify(a.body)).not.toContain('sensitive-backend-stack-detail');
    expect(mocks.logSafeFailure).toHaveBeenCalledWith('auth_health_failure');
    mocks.getServerFirebaseApp.mockImplementationOnce(() => { throw new Error('missing-app'); });
    const b = await runMw(requireRole('admin'), makeReq({ uid: 'u-1', admin: true }));
    expect(b.status).toBe(503); expect(b.nextCalled).toBe(false);
  });
  it('enforces strict admin:true without role/roles/super_admin fallbacks', async () => {
    const g = requireStrictAdminClaim({ unauthorizedBody: { code: 'unauthorized' }, forbiddenBody: { code: 'admin_claim_required' } });
    mocks.getUser.mockResolvedValueOnce({ uid: 'u-r', disabled: false, customClaims: { role: 'admin', roles: ['admin'], super_admin: true } });
    const d = await runMw(g, makeReq({ uid: 'u-r', admin: true }));
    expect(d.status).toBe(403); expect(d.body).toEqual({ code: 'admin_claim_required' }); expect(d.nextCalled).toBe(false);
    mocks.getUser.mockResolvedValueOnce({ uid: 'u-a', disabled: false, customClaims: { admin: true } });
    expect((await runMw(g, makeReq({ uid: 'u-a' }))).nextCalled).toBe(true);
  });
  it('returns false and writes 403 from authorizeFreshRole on missing role', async () => {
    mocks.getUser.mockResolvedValue({ uid: 'u-1', disabled: false, customClaims: { moderator: true } });
    const s = makeRes();
    expect(await authorizeFreshRole(makeReq({ uid: 'u-1', admin: true }), s.res, ['trust_safety', 'admin'])).toBe(false);
    expect(s.getStatus()).toBe(403);
  });
});
