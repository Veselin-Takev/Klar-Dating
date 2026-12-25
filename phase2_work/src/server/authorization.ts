import type { NextFunction, Request, Response } from 'express';
import { AuthErrorCode, FirebaseAuthError, getAuth } from 'firebase-admin/auth';
import { getServerFirebaseApp } from './db';
import { logSafeFailure } from './safeErrorLog';

export type KlarRole = 'user' | 'moderator' | 'support' | 'trust_safety' | 'finance' | 'admin' | 'super_admin';
const PRIVILEGED: readonly KlarRole[] = ['moderator', 'support', 'trust_safety', 'finance', 'admin', 'super_admin'];
const VALID_ROLES = new Set<string>(['user', ...PRIVILEGED]);
const INVALID_CODES = [AuthErrorCode.USER_NOT_FOUND, AuthErrorCode.USER_DISABLED] as const;

export type FreshClaimLookupResult =
  | { ok: true; uid: string; claims: Record<string, unknown> }
  | { ok: false; status: 401 | 503 };

const hasOwn = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isInvalidUserErr = (e: unknown) => e instanceof FirebaseAuthError && INVALID_CODES.some(c => e.hasCode(c));

export function currentUserId(req: Request): string | null {
  const uid = (req as { user?: { uid?: unknown } }).user?.uid;
  return typeof uid === 'string' && uid.trim().length > 0 ? uid : null;
}

/** Load authoritative custom claims directly from Firebase Admin Auth (no token merge, no cache). */
export async function loadFreshCustomClaims(req: Request): Promise<FreshClaimLookupResult> {
  const uid = currentUserId(req);
  if (!uid) return { ok: false, status: 401 };
  try {
    const record = await getAuth(getServerFirebaseApp()).getUser(uid);
    if (record.disabled === true) return { ok: false, status: 401 };
    const raw = record.customClaims;
    const claims = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    return { ok: true, uid, claims };
  } catch (err) {
    if (isInvalidUserErr(err)) return { ok: false, status: 401 };
    logSafeFailure('auth_health_failure');
    return { ok: false, status: 503 };
  }
}

function extractRoles(claims: Record<string, unknown>): Set<KlarRole> {
  const claimed = new Set<KlarRole>();
  if (hasOwn(claims, 'admin') && claims['admin'] === true) claimed.add('admin');
  if (hasOwn(claims, 'role') && typeof claims['role'] === 'string' && VALID_ROLES.has(claims['role'])) claimed.add(claims['role'] as KlarRole);
  if (hasOwn(claims, 'roles') && Array.isArray(claims['roles'])) {
    for (const r of claims['roles']) if (typeof r === 'string' && VALID_ROLES.has(r)) claimed.add(r as KlarRole);
  }
  for (const r of PRIVILEGED) if (hasOwn(claims, r) && claims[r] === true) claimed.add(r);
  return claimed;
}

function sendErr(res: Response, status: 401 | 503, body401: Record<string, unknown>): void {
  res.status(status).json(status === 401 ? body401 : { error: 'Authorization service temporarily unavailable' });
}

export async function authorizeFreshRole(req: Request, res: Response, roles: readonly KlarRole[]): Promise<boolean> {
  const lookup = await loadFreshCustomClaims(req);
  if (!lookup.ok) { sendErr(res, lookup.status, { error: 'Unauthorized' }); return false; }
  const claimed = extractRoles(lookup.claims);
  if (roles.some(r => claimed.has(r)) || claimed.has('super_admin')) return true;
  res.status(403).json({ error: 'Forbidden' });
  return false;
}

/** Express middleware enforcing fresh Firebase Auth custom claims without caching. */
export function requireRole(...roles: KlarRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    void authorizeFreshRole(req, res, roles).then(
      ok => { if (ok) { try { next(); } catch (err) { next(err); } } },
      () => {
        logSafeFailure('auth_health_failure');
        if (!res.headersSent) res.status(503).json({ error: 'Authorization service temporarily unavailable' });
      },
    );
  };
}

/** Strict admin guard: requires fresh boolean custom claim admin:true (no role/roles fallbacks). */
export function requireStrictAdminClaim(opts?: { unauthorizedBody?: Record<string, unknown>; forbiddenBody?: Record<string, unknown> }) {
  const b401 = opts?.unauthorizedBody ?? { error: 'Unauthorized' };
  const b403 = opts?.forbiddenBody ?? { error: 'Forbidden' };
  return (req: Request, res: Response, next: NextFunction) => {
    void loadFreshCustomClaims(req).then(
      lookup => {
        if (!lookup.ok) { sendErr(res, lookup.status, b401); return; }
        if (hasOwn(lookup.claims, 'admin') && lookup.claims['admin'] === true) {
          try { next(); } catch (err) { next(err); }
          return;
        }
        res.status(403).json(b403);
      },
      () => {
        logSafeFailure('auth_health_failure');
        if (!res.headersSent) res.status(503).json({ error: 'Authorization service temporarily unavailable' });
      },
    );
  };
}

export function assertSelf(req: Request, requestedUid: unknown): string {
  const own = currentUserId(req);
  if (!own) throw new Error('Unauthorized');
  if (requestedUid !== undefined && requestedUid !== null && requestedUid !== '' && requestedUid !== own) throw new Error('Forbidden');
  return own;
}
