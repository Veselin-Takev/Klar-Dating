import type { NextFunction, Request, Response } from 'express';
import {
  AuthErrorCode,
  FirebaseAuthError,
  getAuth,
  type DecodedIdToken,
} from 'firebase-admin/auth';
import { validateServerAuthSession } from '../../lib/authSessionSchema';
import { getDb, getServerFirebaseApp } from '../db';
import { logSafeFailure } from '../safeErrorLog';

const INVALID_ID_TOKEN_ERROR_CODES = [
  AuthErrorCode.INVALID_ARGUMENT,
  AuthErrorCode.INVALID_ID_TOKEN,
  AuthErrorCode.ID_TOKEN_EXPIRED,
  AuthErrorCode.ID_TOKEN_REVOKED,
  AuthErrorCode.USER_DISABLED,
  AuthErrorCode.USER_NOT_FOUND,
] as const;

function isInvalidIdTokenError(error: unknown): boolean {
  return error instanceof FirebaseAuthError
    && INVALID_ID_TOKEN_ERROR_CODES.some(code => error.hasCode(code));
}

/** Verify the Firebase token, deletion hold, and session identity before forwarding. */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !/^Bearer\s+[^\s]+$/.test(authHeader.trim())) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid token' });
  }

  const idToken = authHeader.trim().slice('Bearer '.length).trim();
  if (!idToken || idToken.split('.').length !== 3) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid token' });
  }

  let decodedToken: DecodedIdToken;
  try {
    const adminApp = getServerFirebaseApp();
    const authInstance = getAuth(adminApp);
    // Always check revocation and disabled-user state for protected requests.
    decodedToken = await authInstance.verifyIdToken(idToken, true);
  } catch (error) {
    if (isInvalidIdTokenError(error)) {
      return res.status(401).json({ error: 'Forbidden: Invalid token' });
    }
    logSafeFailure('auth_health_failure');
    return res.status(503).json({ error: 'Authentication service temporarily unavailable' });
  }

  const uid = typeof decodedToken.uid === 'string' ? decodedToken.uid : '';
  if (uid.trim().length === 0) {
    return res.status(401).json({ error: 'Forbidden: Invalid token' });
  }

  let deletionPending: boolean;
  try {
    const deletionSnapshot = await getDb()
      .collection('account_deletions')
      .doc(uid)
      .get();
    deletionPending = deletionSnapshot.exists;
  } catch {
    logSafeFailure('account_status_read_failure');
    return res.status(503).json({ error: 'Account status temporarily unavailable' });
  }

  if (deletionPending) {
    return res.status(409).json({ code: 'account_deletion_pending' });
  }

  const session = validateServerAuthSession(decodedToken);
  if (session.isAuthenticated !== true || session.user?.uid !== uid) {
    return res.status(401).json({ error: 'Forbidden: Invalid token' });
  }

  req.user = decodedToken;
  req.session = session;
  return next();
}