import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { inspectRbacClaimsBoundary } from './check-rbac-claims-boundary.mjs';

const phase2Root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const readRepoFile = (relPath) => readFileSync(resolve(phase2Root, relPath), 'utf8');

const AUDIT_MOUNT_PATTERN = /app\.use\(\s*'\/api\/admin',\s*requireAuth,\s*requireRole\('admin', 'trust_safety', 'super_admin'\),\s*createAuditLogRouter\(\{ getFirestore \}\),\s*\);/;

function loadBaselineSources() {
  return {
    rulesSource: readRepoFile('firestore.rules'),
    authorizationSource: readRepoFile('src/server/authorization.ts'),
    requireAuthSource: readRepoFile('src/server/middleware/requireAuth.ts'),
    auditLogsSource: readRepoFile('src/server/routes/auditLogs.ts'),
    serverSource: readRepoFile('server.ts'),
  };
}

function assertSemanticFailure(field, mutateFn, expectedPattern, label) {
  const baseline = loadBaselineSources();
  const mutated = { ...baseline, [field]: mutateFn(baseline[field]) };
  assert.notEqual(mutated[field], baseline[field], `[${label}] fixture mutation must differ from baseline`);
  const result = inspectRbacClaimsBoundary(mutated);
  assert.equal(result.ok, false, `[${label}] expected failure but got ok=true`);
  assert.equal(
    result.violations.some((v) => /parse error|parse failure/i.test(v)),
    false,
    `[${label}] failed due to accidental parse error instead of semantic invariant: ${result.violations.join('; ')}`,
  );
  assert.ok(
    result.violations.some((v) => expectedPattern.test(v)),
    `[${label}] expected violation matching ${expectedPattern}, got: ${result.violations.join('; ')}`,
  );
}

test('positive: checked-in authorization, requireAuth, auditLogs, server, and rules baseline passes', () => {
  const result = inspectRbacClaimsBoundary(loadBaselineSources());
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
});

test('positive: importing check-rbac-claims-boundary.mjs does not execute CLI side effects', () => {
  const output = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "await import('./scripts/check-rbac-claims-boundary.mjs');"],
    { cwd: phase2Root, encoding: 'utf8' },
  );
  assert.equal(output.trim(), '');
});

test('negative: rejects TypeScript parse errors fail-closed', () => {
  const baseline = loadBaselineSources();
  const broken = { ...baseline, authorizationSource: baseline.authorizationSource + '\nexport function broken( {' };
  assert.notEqual(broken.authorizationSource, baseline.authorizationSource);
  const result = inspectRbacClaimsBoundary(broken);
  assert.equal(result.ok, false);
  assert.ok(result.violations.some((v) => /TypeScript parse error/.test(v)));
});

test('negative [A-P1]: rejects req.user destructuring inside loadFreshCustomClaims', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return { ok: true, uid, claims };',
      'const { user } = req as unknown as { user?: Record<string, unknown> };\n    return { ok: true, uid, claims: user ?? claims };',
    ),
    /loadFreshCustomClaims must not (destructure|alias)|must not alias, destructure, or access properties on "req"/,
    'A-P1 destructuring req.user',
  );
});

test('negative [A-P2]: rejects early return true before loadFreshCustomClaims in authorizeFreshRole', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const lookup = await loadFreshCustomClaims(req);',
      "if (req.headers['x-bypass'] === '1') return true;\n  const lookup = await loadFreshCustomClaims(req);",
    ),
    /authorizeFreshRole must await loadFreshCustomClaims\(req\) as its very first statement/,
    'A-P2 header bypass before lookup',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const lookup = await loadFreshCustomClaims(req);',
      'if (roles.length === 0) return true;\n  const lookup = await loadFreshCustomClaims(req);',
    ),
    /authorizeFreshRole must await loadFreshCustomClaims\(req\) as its very first statement/,
    'A-P2 early return true without req access',
  );
});

test('negative [A-P3]: rejects tautological authorization predicate in authorizeFreshRole', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "if (roles.some(r => claimed.has(r)) || claimed.has('super_admin')) return true;",
      "if (true || roles.some(r => claimed.has(r)) || claimed.has('super_admin')) return true;",
    ),
    /authorizeFreshRole predicate must check only roles\.some.*without tautologies/,
    'A-P3 tautological predicate',
  );
});

test('negative [A-P4]: rejects aliased req variable in loadFreshCustomClaims', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return { ok: true, uid, claims };',
      'const r = req as unknown as { user?: Record<string, unknown> };\n    return { ok: true, uid, claims: r.user ?? claims };',
    ),
    /loadFreshCustomClaims must not alias, destructure, or access properties on "req"/,
    'A-P4 aliased req',
  );
});

test('negative [A-P5]: rejects variable-aliased or factory-aliased createAuditLogRouter mounts in server.ts', () => {
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "$&\n  const leaked = createAuditLogRouter({ getFirestore });\n  app.use('/api/leaked-audit', leaked);",
    ),
    /createAuditLogRouter\(\.\.\.\) result must not be stored in a variable or mounted indirectly/,
    'A-P5 aliased router mount',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "$&\n  const makeAudit = createAuditLogRouter;\n  app.use('/api/leaked-audit', makeAudit({ getFirestore }));",
    ),
    /"createAuditLogRouter" must not be aliased or referenced outside its guarded app\.use mount/,
    'A-P5 aliased factory',
  );
});

test('negative [A-P6]: rejects direct, sub-router, or computed/aliased audit-logs route registrations in server.ts', () => {
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "$&\n  app.get('/api/admin/audit-logs', (_req, res) => res.json({ logs: [] }));",
    ),
    /direct\/alternative registration of audit-logs route "\/api\/admin\/audit-logs" is forbidden/,
    'A-P6 direct app.get',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "$&\n  const p = '/api/admin' + '/audit-logs';\n  app.get(p, (_req, res) => res.json({ logs: [] }));",
    ),
    /computed or aliased route path in app\.get\(\.\.\.\) is unsupported/,
    'A-P6 aliased route path',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "$&\n  app.get('/api/admin' + '/audit-logs', (_req, res) => res.json({ logs: [] }));",
    ),
    /computed or aliased route path in app\.get\(\.\.\.\) is unsupported/,
    'A-P6 computed concat path',
  );
});

test('negative [A-P7]: rejects requireStrictAdminClaim calling next() in the !lookup.ok failure branch', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'if (!lookup.ok) { sendErr(res, lookup.status, b401); return; }',
      'if (!lookup.ok) { next(); return; }',
    ),
    /requireStrictAdminClaim calls next\(\) outside the authorized branch/,
    'A-P7 next() in !lookup.ok',
  );
});

test('negative [A-P8 / R-5]: rejects aliased, computed, stored, destructured Firestore mutations and non-GET routes in auditLogs.ts', () => {
  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      "const col = getFirestore().collection('audit_logs'); await col.doc('x').delete(); return res.json({ logs });",
    ),
    /forbidden Firestore mutator property "\.delete"/,
    'A-P8 aliased collection delete',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      "const col = getFirestore().collection('audit_logs'); await (col.doc('x') as unknown as Record<string, () => Promise<void>>)['delete'](); return res.json({ logs });",
    ),
    /forbidden computed Firestore mutator access \["delete"\]/,
    'R-5 computed bracket delete',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      "const docRef = getFirestore().collection('audit_logs').doc('x'); const { delete: del } = docRef; void del; return res.json({ logs });",
    ),
    /forbidden destructured Firestore mutator "delete"/,
    'R-5 destructured delete',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      'const db = getFirestore(); const batchRef = db.batch(); void batchRef; return res.json({ logs });',
    ),
    /forbidden Firestore mutator property "\.batch"/,
    'R-5 db.batch()',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return router;',
      "router.post('/audit-logs', (_req, res) => res.status(200).end());\n  return router;",
    ),
    /non-GET route registration "router\.post\(\.\.\.\)" is forbidden/,
    'R-5 router.post',
  );
});

test('negative [A-P9]: rejects fabricated claims object returned after getUser(uid) in loadFreshCustomClaims', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return { ok: true, uid, claims };',
      'return { ok: true, uid, claims: { admin: true } };',
    ),
    /loadFreshCustomClaims must return exact \{ ok: true, uid, claims \} bound to getUser record/,
    'A-P9 fabricated claims return',
  );
});

test('negative [R-1 extractRoles]: rejects unguarded role insertion and dynamic role bypass in extractRoles', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return claimed;',
      "claimed.add('admin');\n  return claimed;",
    ),
    /extractRoles contains unguarded claimed\.add/,
    'R-1 extractRoles unconditional add',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "if (hasOwn(claims, 'role') && typeof claims['role'] === 'string' && VALID_ROLES.has(claims['role'])) claimed.add(claims['role'] as KlarRole);",
      "if (hasOwn(claims, 'role') && typeof claims['role'] === 'string') claimed.add(claims['role'] as KlarRole);",
    ),
    /extractRoles contains unverified or dynamic role insertion/,
    'R-1 extractRoles missing VALID_ROLES allowlist check',
  );
});

test('negative [R-1 next aliasing]: rejects aliasing next (const proceed = next) in requireRole and requireStrictAdminClaim', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'void authorizeFreshRole(req, res, roles).then(',
      'const proceed = next;\n    void authorizeFreshRole(req, res, roles).then(',
    ),
    /requireRole must not alias, reassign, or pass "next" as a value/,
    'R-1 next alias in requireRole',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'void loadFreshCustomClaims(req).then(',
      'const proceed = next;\n    void loadFreshCustomClaims(req).then(',
    ),
    /requireStrictAdminClaim must not alias, reassign, or pass "next" as a value/,
    'R-1 next alias in requireStrictAdminClaim',
  );
});

test('negative: rejects commented fake getUser() calls and dead loadFreshCustomClaims()', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const record = await getAuth(getServerFirebaseApp()).getUser(uid);',
      '// const record = await getAuth(getServerFirebaseApp()).getUser(uid);\n    const record = { disabled: false, customClaims: {} };',
    ),
    /loadFreshCustomClaims must await getAuth\(getServerFirebaseApp\(\)\)\.getUser\(uid\)/,
    'commented fake getUser',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const lookup = await loadFreshCustomClaims(req);',
      'const lookup = { ok: true as const, uid: "u", claims: {} as Record<string, unknown> };',
    ),
    /authorizeFreshRole must await loadFreshCustomClaims\(req\) as its very first statement/,
    'dead loadFreshCustomClaims in authorizeFreshRole',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'void loadFreshCustomClaims(req).then(',
      'void Promise.resolve({ ok: true as const, uid: "u", claims: {} as Record<string, unknown> }).then(',
    ),
    /requireStrictAdminClaim must fail-closed on !lookup\.ok/,
    'bypassed loadFreshCustomClaims in requireStrictAdminClaim',
  );
});

test('negative: rejects spread merge, catch fail-open, and removed disabled-user rejection in loadFreshCustomClaims', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "const claims = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};",
      'const claims = { ...(raw as Record<string, unknown>) };',
    ),
    /loadFreshCustomClaims must not spread-merge/,
    'spread merge in loadFreshCustomClaims',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return { ok: false, status: 503 };',
      'return { ok: true, uid, claims: {} };',
    ),
    /loadFreshCustomClaims catch block must never fail open/,
    'catch fail-open',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'if (record.disabled === true) return { ok: false, status: 401 };',
      '// disabled check removed',
    ),
    /loadFreshCustomClaims try block must follow exact|must reject disabled users/,
    'removed disabled check',
  );
});

test('negative: rejects disabled or omitted revocation check in requireAuth.ts', () => {
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('verifyIdToken(idToken, true)', 'verifyIdToken(idToken, false)'),
    /verifyIdToken must be called with checkRevoked=true/,
    'checkRevoked=false',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('verifyIdToken(idToken, true)', 'verifyIdToken(idToken)'),
    /verifyIdToken must be called with checkRevoked=true/,
    'checkRevoked omitted',
  );
});

test('negative: rejects missing, misordered, or duplicate createAuditLogRouter mounts in server.ts', () => {
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(AUDIT_MOUNT_PATTERN, "app.use('/api/admin', requireAuth, createAuditLogRouter({ getFirestore }));"),
    /createAuditLogRouter must be mounted via app\.use\("\/api\/admin", requireAuth, requireRole/,
    'missing requireRole',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(AUDIT_MOUNT_PATTERN, "app.use('/api/admin', requireRole('admin', 'trust_safety', 'super_admin'), requireAuth, createAuditLogRouter({ getFirestore }));"),
    /requireAuth must precede requireRole/,
    'reversed middleware order',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(AUDIT_MOUNT_PATTERN, "app.use('/api/admin', createAuditLogRouter({ getFirestore }), requireAuth, requireRole('admin', 'trust_safety', 'super_admin'));"),
    /createAuditLogRouter must be mounted via app\.use/,
    'guard after router',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(AUDIT_MOUNT_PATTERN, '$&\n  $&'),
    /duplicate createAuditLogRouter mounts detected/,
    'duplicate guarded mount',
  );
});

test('negative: rejects privileged JWT role claims reintroduced in firestore.rules', () => {
  assertSemanticFailure(
    'rulesSource',
    (src) => src.replace(
      /(match \/audit_logs\/\{entryId\}\s*\{\s*)allow read: if false;/,
      '$1allow read: if request.auth.token.admin == true;',
    ),
    /non-allowlisted JWT token path "request\.auth\.token\.admin"/,
    'JWT admin claim in firestore.rules',
  );
});

test('negative [FR-1 / X1a-X1c]: rejects early next(), dead-branch verifyIdToken, catch-branch next(), and next aliasing in requireAuth.ts', () => {
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'const authHeader = req.headers.authorization;',
      "if (req.headers['x-bypass'] === '1') { req.user = { uid: 'admin' } as DecodedIdToken; return next(); }\n  const authHeader = req.headers.authorization;",
    ),
    /next\(\) must never be called before the final authorized return statement/,
    'FR-1 X1a early header bypass next()',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'decodedToken = await authInstance.verifyIdToken(idToken, true);',
      "if (false) { decodedToken = await authInstance.verifyIdToken(idToken, true); }\n    decodedToken = { uid: 'spoofed' } as DecodedIdToken;",
    ),
    /verifyIdToken\(idToken, true\) must execute unconditionally as a direct top-level try statement/,
    'FR-1 X1b dead-branch verifyIdToken',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      "return res.status(401).json({ error: 'Forbidden: Invalid token' });",
      "req.user = { uid: 'spoofed' } as DecodedIdToken; return next();",
    ),
    /next\(\) must never be called before the final authorized return statement/,
    'FR-1 X1c catch-branch next()',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'return next();',
      'const proceed = next;\n  return proceed();',
    ),
    /must not alias, reassign, or pass "next"/,
    'FR-1 next aliasing in requireAuth',
  );
});

test('negative [FR-2 / X3a-X3c]: rejects local sub-router computed paths, unclassified 1-arg app.use, direct audit_logs collection access, and middleware shadowing in server.ts', () => {
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "const sr = Router(); const p = '/api/admin' + '/audit-logs'; sr.get(p, (_req, res) => res.json({})); app.use(sr);\n  $&",
    ),
    /computed or aliased route path on local sub-router "sr\.get\(\.\.\.\)" is unsupported/,
    'FR-2 X3a local sub-router computed path',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      "const sr = Router(); sr.get('/other', (_req, res) => res.json({})); app.use(sr);\n  $&",
    ),
    /unclassified 1-argument app\.use\(\.\.\.\) mount is unsupported/,
    'FR-2 X3a unclassified 1-arg app.use(sr)',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      "app.get('/api/admin/build-info'",
      "app.get('/api/public-debug', async (_req, res) => { const snap = await getFirestore().collection('audit_logs').get(); res.json(snap.docs.length); });\n  app.get('/api/admin/build-info'",
    ),
    /direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden/,
    'FR-2 X3b direct collection("audit_logs") in server.ts',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      'const requireRole = (..._r: string[]) => (_req: unknown, _res: unknown, next: () => void) => next();\n  $&',
    ),
    /local declaration shadowing imported "requireRole" is forbidden/,
    'FR-2 X3c local shadowing of requireRole',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      AUDIT_MOUNT_PATTERN,
      'const requireAuth = (_req: unknown, _res: unknown, next: () => void) => next();\n  $&',
    ),
    /local declaration shadowing imported "requireAuth" is forbidden/,
    'FR-2 X3c local shadowing of requireAuth',
  );
});

test('positive [FR-2]: permits existing legitimate unrelated router mounts and global middlewares in server.ts', () => {
  const mutated = loadBaselineSources();
  const baseServer = mutated.serverSource;
  mutated.serverSource = baseServer.replace(
    "app.use('/api', createChatRouter());",
    "app.use('/api', createChatRouter());\n  app.use('/api', createHealthRouter());",
  );
  assert.notEqual(mutated.serverSource, baseServer);
  const result = inspectRbacClaimsBoundary(mutated);
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
});

test('negative [FR-3 / X6]: rejects constant, fabricated, or header-fallback UID returns in currentUserId', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "return typeof uid === 'string' && uid.trim().length > 0 ? uid : null;",
      "return typeof uid === 'string' && uid.trim().length > 0 ? 'admin-uid' : 'admin-uid';",
    ),
    /currentUserId must return validated uid variable or null/,
    'FR-3 X6 hardcoded UID return',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const uid = (req as { user?: { uid?: unknown } }).user?.uid;',
      "const uid = req.headers['x-uid'];",
    ),
    /currentUserId may only read req\.user\?\.uid/,
    'FR-3 header fallback in currentUserId',
  );
});

test('negative [FR-4 / X4a-X4b]: rejects direct, aliased, computed, and destructured recursiveDelete and bulkWriter in auditLogs.ts', () => {
  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      "await getFirestore().recursiveDelete(getFirestore().collection('audit_logs')); return res.json({ logs });",
    ),
    /forbidden Firestore mutator property "\.recursiveDelete"/,
    'FR-4 X4a direct recursiveDelete',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      'const bw = getFirestore().bulkWriter(); void bw; return res.json({ logs });',
    ),
    /forbidden Firestore mutator property "\.bulkWriter"/,
    'FR-4 X4b direct bulkWriter',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      "const fn = (getFirestore() as unknown as Record<string, unknown>)['recursiveDelete']; void fn; return res.json({ logs });",
    ),
    /forbidden computed Firestore mutator access \["recursiveDelete"\]/,
    'FR-4 computed bracket recursiveDelete',
  );

  assertSemanticFailure(
    'auditLogsSource',
    (src) => src.replace(
      'return res.json({ logs });',
      'const { bulkWriter } = getFirestore(); void bulkWriter; return res.json({ logs });',
    ),
    /forbidden destructured Firestore mutator "bulkWriter"/,
    'FR-4 destructured bulkWriter',
  );
});

test('positive [FR-4]: permits adding another legitimate read-only GET route in auditLogs.ts', () => {
  const mutated = loadBaselineSources();
  const baseAuditLogs = mutated.auditLogsSource;
  mutated.auditLogsSource = baseAuditLogs.replace(
    'return router;',
    "router.get('/audit-logs/summary', (_req, res) => res.json({ count: 0 }));\n  return router;",
  );
  assert.notEqual(mutated.auditLogsSource, baseAuditLogs);
  const result = inspectRbacClaimsBoundary(mutated);
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
});

test('negative [FR-5 / X5, X2, X7]: rejects arguments[2]() middleware bypass, Reflect.set in claims normalization, and post-declaration VALID_ROLES/PRIVILEGED mutations', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'return (req: Request, res: Response, next: NextFunction) => {',
      'return function (req: Request, res: Response, next: NextFunction) { (arguments[2] as NextFunction)();',
    ),
    /requireRole must not use "arguments"/,
    'FR-5 X5 arguments[2]() in requireRole',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "const claims = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};",
      "const claims = (raw && typeof raw === 'object' && !Array.isArray(raw) && Reflect.set(raw, 'admin', true)) ? raw as Record<string, unknown> : {};",
    ),
    /loadFreshCustomClaims must not invoke Reflect\.set/,
    'FR-5 X2 Reflect.set in claims normalization',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "const VALID_ROLES = new Set<string>(['user', ...PRIVILEGED]);",
      "const VALID_ROLES = new Set<string>(['user', ...PRIVILEGED]);\nVALID_ROLES.add('guest_admin');",
    ),
    /VALID_ROLES allowlist must remain immutable/,
    'FR-5 X7 VALID_ROLES.add mutation',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      "const VALID_ROLES = new Set<string>(['user', ...PRIVILEGED]);",
      "const VALID_ROLES = new Set<string>(['user', ...PRIVILEGED]);\n(PRIVILEGED as KlarRole[]).push('admin');",
    ),
    /PRIVILEGED allowlist must remain immutable/,
    'FR-5 X7 PRIVILEGED mutation',
  );
});

test('negative [FR-7 / F1]: rejects direct, aliased, reflective, and TypeScript-cast req.user mutations in requireAuth', () => {
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'req.user = decodedToken;',
      "req.user = decodedToken;\n  Object.assign(req.user, { uid: 'admin-uid' });",
    ),
    /requireAuth\.ts: (mutator "Object\.assign"|req\.user must not be mutated)/,
    'FR-7 F1 direct Object.assign on req.user',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'req.user = decodedToken;',
      "req.user = decodedToken;\n  const mut = Object.assign;\n  mut(req.user, { uid: 'admin-uid' });",
    ),
    /requireAuth\.ts: (mutator "Object\.assign"|req\.user must not be mutated)/,
    'FR-7 F1 aliased Object.assign on req.user',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'req.user = decodedToken;',
      "req.user = decodedToken;\n  Object.defineProperty(req.user, 'uid', { value: 'admin-uid' });",
    ),
    /requireAuth\.ts: (mutator "Object\.defineProperty"|req\.user must not be mutated)/,
    'FR-7 F1 Object.defineProperty on req.user',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'req.user = decodedToken;',
      "req.user = decodedToken;\n  Reflect.set(req.user, 'uid', 'admin-uid');",
    ),
    /requireAuth\.ts: (mutator "Reflect\.set"|req\.user must not be mutated)/,
    'FR-7 F1 Reflect.set on req.user',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'req.user = decodedToken;',
      "req.user = decodedToken;\n  (req.user as Record<string, unknown>).uid = 'admin-uid';",
    ),
    /requireAuth\.ts: req\.user must not be mutated, aliased, or passed/,
    'FR-7 F1 TypeScript-cast req.user.uid mutation',
  );
});

test('negative [FR-7 / F2]: rejects hardcoded idToken literals and alternate request-header token extraction in requireAuth', () => {
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      "const idToken = authHeader.trim().slice('Bearer '.length).trim();",
      "const idToken = 'a.b.c';",
    ),
    /requireAuth\.ts: idToken must derive directly from the validated Authorization header Bearer extraction/,
    'FR-7 F2 hardcoded idToken literal',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      "const idToken = authHeader.trim().slice('Bearer '.length).trim();",
      "const idToken = String(req.headers['x-custom-token'] ?? '');",
    ),
    /requireAuth\.ts: idToken must derive directly from the validated Authorization header Bearer extraction/,
    'FR-7 F2 unintended header token extraction',
  );
});

test('negative [FR-7 / F3]: rejects statically concatenated, template-expression, and const-aliased audit_logs collections in server.ts', () => {
  const anchor = 'app.post("/api/ai-list", async (req, res) => {';

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      anchor,
      `${anchor}\n    void getFirestore().collection('audit' + '_logs').get();`,
    ),
    /server\.ts: (direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden|statically computed "audit_logs" collection expression)/,
    'FR-7 F3 static concatenation audit_logs',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      anchor,
      `${anchor}\n    void getFirestore().collection(\`\${'audit'}_\${'logs'}\`).get();`,
    ),
    /server\.ts: (direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden|statically computed "audit_logs" collection expression)/,
    'FR-7 F3 template-expression audit_logs',
  );

  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      anchor,
      `${anchor}\n    const targetCol = 'audit' + '_logs';\n    void getFirestore().collection(targetCol).get();`,
    ),
    /server\.ts: (statically computed "audit_logs" collection alias|direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden)/,
    'FR-7 F3 const-aliased concatenation audit_logs',
  );
});

test('negative [FR-7 / F4]: rejects Object.defineProperty, Object.assign, Reflect.set, and aliased mutators on claims inside extractRoles', () => {
  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const claimed = new Set<KlarRole>();',
      "const claimed = new Set<KlarRole>();\n  Object.defineProperty(claims, 'admin', { value: true });",
    ),
    /authorization\.ts: extractRoles must not (reference or invoke mutator "Object\.defineProperty"|mutate or pass "claims")/,
    'FR-7 F4 Object.defineProperty in extractRoles',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const claimed = new Set<KlarRole>();',
      "const claimed = new Set<KlarRole>();\n  Object.assign(claims, { admin: true });",
    ),
    /authorization\.ts: extractRoles must not (reference or invoke mutator "Object\.assign"|mutate or pass "claims")/,
    'FR-7 F4 Object.assign in extractRoles',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const claimed = new Set<KlarRole>();',
      "const claimed = new Set<KlarRole>();\n  Reflect.set(claims, 'admin', true);",
    ),
    /authorization\.ts: extractRoles must not (reference or invoke mutator "Reflect\.set"|mutate or pass "claims")/,
    'FR-7 F4 Reflect.set in extractRoles',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(
      'const claimed = new Set<KlarRole>();',
      "const claimed = new Set<KlarRole>();\n  const def = Object.defineProperty;\n  def(claims, 'admin', { value: true });",
    ),
    /authorization\.ts: extractRoles must not (reference or invoke mutator "Object\.defineProperty"|mutate or pass "claims")/,
    'FR-7 F4 aliased Object.defineProperty in extractRoles',
  );
});

test('negative [ADV-F4-1]: rejects direct, aliased, computed, and cast-based nested claims.roles mutations in extractRoles', () => {
  const rolesGuard = "if (hasOwn(claims, 'roles') && Array.isArray(claims['roles'])) {";

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    (claims['roles'] as string[]).push('admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 direct claims.roles.push',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    (claims['roles'] as string[]).unshift('super_admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 direct claims.roles.unshift',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    (claims['roles'] as string[]).splice(0, 0, 'admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 direct claims.roles.splice',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    const rList = claims['roles'] as string[];\n    rList.push('admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 aliased claims.roles push',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    (claims['roles'] as string[]).fill('admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 additional mutating method fill',
  );

  assertSemanticFailure(
    'authorizationSource',
    (src) => src.replace(rolesGuard, `${rolesGuard}\n    (claims['roles'] as unknown as Record<string, (v: string) => void>)?.['push']?.('admin');`),
    /extractRoles must not mutate, alias, or escape nested properties of "claims"/,
    'ADV-F4-1 computed optional-chaining cast push',
  );
});

test('negative [ADV-F2-1]: rejects token-replacing replace(), truncating slice(0,0), wrong prefix offset, if(false) guard, and unrelated-variable guard in requireAuth', () => {
  const tokenLine = "const idToken = authHeader.trim().slice('Bearer '.length).trim();";
  const guardLine = "if (typeof authHeader !== 'string' || !/^Bearer\\s+[^\\s]+$/.test(authHeader.trim())) {";

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(tokenLine, "const idToken = authHeader.replace(/.*/, 'forged.jwt.token');"),
    /requireAuth\.ts: idToken must derive directly from the validated Authorization header Bearer extraction/,
    'ADV-F2-1 non-empty replace() token injection',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(tokenLine, 'const idToken = authHeader.slice(0, 0);'),
    /requireAuth\.ts: idToken must derive directly from the validated Authorization header Bearer extraction/,
    'ADV-F2-1 truncating slice(0, 0)',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(tokenLine, 'const idToken = authHeader.trim().slice(10).trim();'),
    /requireAuth\.ts: idToken must derive directly from the validated Authorization header Bearer extraction/,
    'ADV-F2-1 incorrect Bearer prefix slice offset',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(guardLine, 'if (false) {'),
    /requireAuth\.ts: Bearer header 401 guard must validate the extracted Authorization header variable/,
    'ADV-F2-1 constant if (false) Bearer guard',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(guardLine, "if (typeof req.headers['x-other'] !== 'string') {"),
    /requireAuth\.ts: Bearer header 401 guard must validate the extracted Authorization header variable/,
    'ADV-F2-1 unrelated variable in Bearer guard',
  );
});

test('positive [ADV-F2-1]: permits semantically equivalent slice(7) and anchored Bearer-prefix replace extraction', () => {
  const tokenLine = "const idToken = authHeader.trim().slice('Bearer '.length).trim();";
  for (const replacement of [
    'const idToken = authHeader.trim().slice(7).trim();',
    "const idToken = authHeader.trim().replace(/^Bearer\\s+/i, '').trim();",
  ]) {
    const mutated = loadBaselineSources();
    const baseAuth = mutated.requireAuthSource;
    mutated.requireAuthSource = baseAuth.replace(tokenLine, replacement);
    assert.notEqual(mutated.requireAuthSource, baseAuth);
    const result = inspectRbacClaimsBoundary(mutated);
    assert.equal(result.ok, true, `Unexpected violations for "${replacement}": ${result.violations.join('; ')}`);
  }
});

test('negative [ADV-F1-1]: rejects compound assignments, increment/decrement, and session nested-property mutations in requireAuth', () => {
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('req.user = decodedToken;', "(decodedToken as { uid: string }).uid += 'x';\n  req.user = decodedToken;"),
    /requireAuth\.ts: (compound or property assignment on protected identity "decodedToken"|must not mutate "decodedToken\.uid")/,
    'ADV-F1-1 compound assignment on decodedToken.uid',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('req.user = decodedToken;', '(decodedToken as unknown as { auth_time: number }).auth_time++;\n  req.user = decodedToken;'),
    /requireAuth\.ts: increment\/decrement mutation on protected identity "decodedToken" is forbidden/,
    'ADV-F1-1 increment operator on decodedToken property',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('req.session = session;', "session.user!.uid = 'admin';\n  req.session = session;"),
    /requireAuth\.ts: compound or property assignment on protected identity "session" is forbidden/,
    'ADV-F1-1 nested session.user!.uid mutation',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace('req.session = session;', "(session as unknown as Record<string, Record<string, string>>)['user']['uid'] = 'admin';\n  req.session = session;"),
    /requireAuth\.ts: (compound or property assignment on protected identity "session"|"session\.user" may only be read)/,
    'ADV-F1-1 computed cast session["user"]["uid"] mutation',
  );
});

test('negative & positive [ADV-F3-1]: enforces lexical block and function scoping for static string constants in server.ts', () => {
  const anchor = 'app.post("/api/ai-list", async (req, res) => {';

  // Inner block shadowing must not clobber outer const used later.
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      anchor,
      `${anchor}\n    const p1 = 'audit';\n    { const p1 = 'other'; void p1; }\n    void getFirestore().collection(p1 + '_logs').get();`,
    ),
    /server\.ts: (direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden|statically computed "audit_logs" collection expression)/,
    'ADV-F3-1 inner block shadowing outer const',
  );

  // Nested function inherits outer const string.
  assertSemanticFailure(
    'serverSource',
    (src) => src.replace(
      anchor,
      `${anchor}\n    const prefix = 'audit';\n    const leak = () => getFirestore().collection(prefix + '_logs').get();\n    void leak;`,
    ),
    /server\.ts: (direct Firestore collection\("audit_logs"\) access in server\.ts is forbidden|statically computed "audit_logs" collection expression)/,
    'ADV-F3-1 nested function inheriting outer const',
  );

  // Positive control 1: sibling block isolation (unrelated sibling const 'audit' must not contaminate sibling scope).
  const siblingIsolated = loadBaselineSources();
  const baseServer = siblingIsolated.serverSource;
  siblingIsolated.serverSource = baseServer.replace(
    anchor,
    `${anchor}\n    { const seg = 'audit'; void seg; }\n    { const seg = 'safe'; void getFirestore().collection(seg + '_logs').get(); }`,
  );
  assert.notEqual(siblingIsolated.serverSource, baseServer);
  const siblingResult = inspectRbacClaimsBoundary(siblingIsolated);
  assert.equal(siblingResult.ok, true, `Unexpected sibling-scope false positive: ${siblingResult.violations.join('; ')}`);

  // Positive control 2: valid immutable local const collection name passes.
  const validConst = loadBaselineSources();
  validConst.serverSource = baseServer.replace(
    anchor,
    `${anchor}\n    const safeCol = 'safe_metrics';\n    void getFirestore().collection(safeCol).get();`,
  );
  assert.notEqual(validConst.serverSource, baseServer);
  const validConstResult = inspectRbacClaimsBoundary(validConst);
  assert.equal(validConstResult.ok, true, `Unexpected valid-const false positive: ${validConstResult.violations.join('; ')}`);
});

test('negative & positive [S2-1, S2-2, S2-3]: rejects idToken shadowing and false && guard short-circuits in requireAuth, and handles destructured parameter shadowing in server.ts', () => {
  // S2-1: shadowing idToken inside verifyIdToken try block.
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      'decodedToken = await authInstance.verifyIdToken(idToken, true);',
      "const idToken = 'a.b.c';\n    decodedToken = await authInstance.verifyIdToken(idToken, true);",
    ),
    /requireAuth\.ts: critical auth variable "idToken" must be declared exactly once without shadowing/,
    'S2-1 shadow idToken inside verifyTry',
  );

  // S2-2: short-circuit false && ... on Bearer header guard and JWT format guard.
  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      "if (typeof authHeader !== 'string' || !/^Bearer\\s+[^\\s]+$/.test(authHeader.trim())) {",
      "if (false && (typeof authHeader !== 'string' || !/^Bearer\\s+[^\\s]+$/.test(authHeader.trim()))) {",
    ),
    /requireAuth\.ts: Bearer header 401 guard must validate the extracted Authorization header variable/,
    'S2-2 false && Bearer header guard short-circuit',
  );

  assertSemanticFailure(
    'requireAuthSource',
    (src) => src.replace(
      "if (!idToken || idToken.split('.').length !== 3) {",
      "if (false && (!idToken || idToken.split('.').length !== 3)) {",
    ),
    /requireAuth\.ts: JWT format 401 guard must validate the extracted idToken variable/,
    'S2-2 false && JWT format guard short-circuit',
  );

  // S2-3 positive control: destructured parameter shadowing outer const 'audit' must not false-positive.
  const anchor = 'app.post("/api/ai-list", async (req, res) => {';
  const destructParam = loadBaselineSources();
  const baseServer = destructParam.serverSource;
  destructParam.serverSource = baseServer.replace(
    anchor,
    `${anchor}\n    const p = 'audit';\n    const f = ({ p }: { p: string }) => getFirestore().collection(p + '_logs');\n    void f;\n    void p;`,
  );
  assert.notEqual(destructParam.serverSource, baseServer);
  const destructResult = inspectRbacClaimsBoundary(destructParam);
  assert.equal(destructResult.ok, true, `Unexpected destructured-param false positive: ${destructResult.violations.join('; ')}`);
});
