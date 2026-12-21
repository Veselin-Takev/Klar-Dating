import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const middleware = readFileSync('src/server/middleware/requireAuth.ts', 'utf8');
const server = readFileSync('server.ts', 'utf8');

test('protected authentication verifies Firebase ID-token revocation', () => {
  expect(middleware).toMatch(/verifyIdToken\(idToken,\s*true\)/);
  expect(middleware).not.toMatch(/verifyIdToken\(idToken,\s*false\)/);
  expect(middleware).toContain('AuthErrorCode.ID_TOKEN_REVOKED');
});

test('the extracted middleware remains wired into the existing global API auth boundary', () => {
  expect(server).toContain("import { requireAuth } from './src/server/middleware/requireAuth';");
  expect(server).not.toContain('const requireAuth = async');
  const boundaryStart = server.indexOf('app.use("/api", (req, res, next) =>');
  const boundaryEnd = server.indexOf('// Compliance purge', boundaryStart);
  expect(boundaryStart).toBeGreaterThanOrEqual(0);
  expect(boundaryEnd).toBeGreaterThan(boundaryStart);
  expect(server.slice(boundaryStart, boundaryEnd)).toContain('return requireAuth(req, res, next);');
});

test('identity is assigned only after token verification, deletion hold, and UID-bound session validation', () => {
  const verified = middleware.indexOf('await authInstance.verifyIdToken');
  const deletionLookup = middleware.indexOf("collection('account_deletions')");
  const deletionGuard = middleware.indexOf('if (deletionPending)');
  const sessionValidation = middleware.indexOf('validateServerAuthSession(decodedToken)');
  const sessionGuard = middleware.indexOf('session.user?.uid !== uid');
  const userAssignment = middleware.indexOf('req.user = decodedToken');
  const sessionAssignment = middleware.indexOf('req.session = session');
  const forwarded = middleware.indexOf('return next();');

  expect(verified).toBeGreaterThanOrEqual(0);
  expect(deletionLookup).toBeGreaterThan(verified);
  expect(deletionGuard).toBeGreaterThan(deletionLookup);
  expect(sessionValidation).toBeGreaterThan(deletionGuard);
  expect(sessionGuard).toBeGreaterThan(sessionValidation);
  expect(userAssignment).toBeGreaterThan(sessionGuard);
  expect(sessionAssignment).toBeGreaterThan(userAssignment);
  expect(forwarded).toBeGreaterThan(sessionAssignment);
});

test('technical Auth and account-status failures are logged through fixed safe events', () => {
  expect(middleware).toContain("logSafeFailure('auth_health_failure')");
  expect(middleware).toContain("logSafeFailure('account_status_read_failure')");
  expect(middleware).toContain("return res.status(503)");
});