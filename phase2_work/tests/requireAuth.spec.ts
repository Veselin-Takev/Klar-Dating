// @vitest-environment node
import type { Request, Response } from 'express';
import { AuthErrorCode, FirebaseAuthError } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionState } from '../src/lib/authSessionSchema';

const mocks = vi.hoisted(() => ({
  getAuth: vi.fn(),
  getDb: vi.fn(),
  getServerFirebaseApp: vi.fn(),
  verifyIdToken: vi.fn(),
  deletionGet: vi.fn(),
  validateServerAuthSession: vi.fn(),
  logSafeFailure: vi.fn(),
}));

vi.mock('firebase-admin/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase-admin/auth')>(),
  getAuth: mocks.getAuth,
}));
vi.mock('../src/server/db', () => ({
  getDb: mocks.getDb,
  getServerFirebaseApp: mocks.getServerFirebaseApp,
}));
vi.mock('../src/lib/authSessionSchema', () => ({
  validateServerAuthSession: mocks.validateServerAuthSession,
}));
vi.mock('../src/server/safeErrorLog', () => ({
  logSafeFailure: mocks.logSafeFailure,
}));

import { requireAuth } from '../src/server/middleware/requireAuth';

type AuthErrorCodeValue = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

const invalidTokenCodes = [
  AuthErrorCode.INVALID_ARGUMENT,
  AuthErrorCode.INVALID_ID_TOKEN,
  AuthErrorCode.ID_TOKEN_EXPIRED,
  AuthErrorCode.ID_TOKEN_REVOKED,
  AuthErrorCode.USER_DISABLED,
  AuthErrorCode.USER_NOT_FOUND,
] as const;

function createDecodedToken(uid = 'user-123'): DecodedIdToken {
  return { uid } as unknown as DecodedIdToken;
}

function createAuthenticatedSession(uid: string): AuthSessionState {
  return {
    user: { uid, email: null, displayName: null, photoURL: null, isAnonymous: false },
    profile: null,
    isAuthenticated: true,
    isAdult: false,
    hasValidConsent: false,
    isVerified: false,
    isModerator: false,
    isAdmin: false,
    role: 'user',
    roles: [],
    status: 'gate_required',
    loadedAt: '2026-12-19T00:00:00.000Z',
  };
}

function createRequest(authorization?: string): Request {
  return {
    headers: authorization === undefined ? {} : { authorization },
  } as unknown as Request;
}

function createResponse() {
  const responseValue = {
    status: vi.fn(),
    json: vi.fn(),
  };
  responseValue.status.mockReturnValue(responseValue);
  return {
    response: responseValue as unknown as Response,
    status: responseValue.status,
    json: responseValue.json,
  };
}

function createFirebaseAuthError(...codes: AuthErrorCodeValue[]): FirebaseAuthError {
  const error = Object.create(FirebaseAuthError.prototype) as FirebaseAuthError;
  Object.defineProperty(error, 'hasCode', {
    value: (candidate: AuthErrorCodeValue) => codes.includes(candidate),
  });
  return error;
}

beforeEach(() => {
  vi.clearAllMocks();
  const decodedToken = createDecodedToken();
  mocks.getServerFirebaseApp.mockReturnValue({ name: '[DEFAULT]' });
  mocks.getAuth.mockReturnValue({ verifyIdToken: mocks.verifyIdToken });
  mocks.verifyIdToken.mockResolvedValue(decodedToken);
  mocks.deletionGet.mockResolvedValue({ exists: false });
  mocks.getDb.mockReturnValue({
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get: mocks.deletionGet })),
    })),
  });
  mocks.validateServerAuthSession.mockReturnValue(createAuthenticatedSession(decodedToken.uid));
});

describe('requireAuth middleware', () => {
  it('rejects a missing Bearer token before contacting Firebase', async () => {
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(mocks.getAuth).not.toHaveBeenCalled();
  });

  it('rejects a malformed JWT envelope before contacting Firebase', async () => {
    const req = createRequest('Bearer not-a-jwt');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(mocks.getAuth).not.toHaveBeenCalled();
  });

  it.each(invalidTokenCodes)('returns 401 for a rejected Firebase token (%s)', async (code) => {
    mocks.verifyIdToken.mockRejectedValue(createFirebaseAuthError(code));
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(mocks.verifyIdToken).toHaveBeenCalledWith('header.payload.signature', true);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(mocks.logSafeFailure).not.toHaveBeenCalled();
  });

  it('returns 503 and emits a fixed safe event for an unexpected Firebase Auth failure', async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error('synthetic backend detail'));
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: 'Authentication service temporarily unavailable' });
    expect(mocks.logSafeFailure).toHaveBeenCalledWith('auth_health_failure');
    expect(next).not.toHaveBeenCalled();
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('synthetic backend detail');
  });

  it.each([AuthErrorCode.INTERNAL_ERROR, AuthErrorCode.INSUFFICIENT_PERMISSION])(
    'returns 503 for Firebase Auth service/configuration errors (%s)',
    async (code) => {
      mocks.verifyIdToken.mockRejectedValue(createFirebaseAuthError(code));
      const req = createRequest('Bearer header.payload.signature');
      const res = createResponse();
      const next = vi.fn();

      await requireAuth(req, res.response, next);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(mocks.logSafeFailure).toHaveBeenCalledWith('auth_health_failure');
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('returns 503 and emits a fixed safe event when the account-deletion status cannot be read', async () => {
    mocks.deletionGet.mockRejectedValue(new Error('synthetic Firestore detail'));
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: 'Account status temporarily unavailable' });
    expect(mocks.logSafeFailure).toHaveBeenCalledWith('account_status_read_failure');
    expect(next).not.toHaveBeenCalled();
    expect(mocks.validateServerAuthSession).not.toHaveBeenCalled();
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('synthetic Firestore detail');
  });

  it('keeps the existing 409 response for an account with a pending deletion', async () => {
    mocks.deletionGet.mockResolvedValue({ exists: true });
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ code: 'account_deletion_pending' });
    expect(mocks.validateServerAuthSession).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a verified token with a missing UID before the deletion lookup', async () => {
    mocks.verifyIdToken.mockResolvedValue(createDecodedToken(''));
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a session that the session validator marks unauthenticated', async () => {
    mocks.validateServerAuthSession.mockReturnValue({
      ...createAuthenticatedSession('user-123'),
      user: null,
      isAuthenticated: false,
      status: 'unauthenticated',
    });
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(req.user).toBeUndefined();
    expect(req.session).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a session whose UID does not match the verified Firebase UID', async () => {
    mocks.validateServerAuthSession.mockReturnValue(createAuthenticatedSession('different-user'));
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(req.user).toBeUndefined();
    expect(req.session).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('sets the verified user and matching authenticated session before forwarding', async () => {
    const decodedToken = createDecodedToken();
    const session = createAuthenticatedSession(decodedToken.uid);
    mocks.verifyIdToken.mockResolvedValue(decodedToken);
    mocks.validateServerAuthSession.mockReturnValue(session);
    const req = createRequest('Bearer header.payload.signature');
    const res = createResponse();
    const next = vi.fn();

    await requireAuth(req, res.response, next);

    expect(mocks.getAuth).toHaveBeenCalledWith({ name: '[DEFAULT]' });
    expect(mocks.verifyIdToken).toHaveBeenCalledWith('header.payload.signature', true);
    expect(mocks.validateServerAuthSession).toHaveBeenCalledWith(decodedToken);
    expect(req.user).toBe(decodedToken);
    expect(req.session).toBe(session);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });
});