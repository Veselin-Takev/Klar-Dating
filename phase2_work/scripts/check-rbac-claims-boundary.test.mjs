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
