import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import {
  collectServerAuditLogFiles,
  inspectAuditLogImmutability,
  inspectAuditLogsRuleBoundary,
  inspectServerAuditLogMutationBoundary,
  parseFirestoreRules,
  tokenizeFirestoreRules,
} from './check-audit-log-immutability.mjs';

const phase2Root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const readRepoFile = (relPath) => readFileSync(resolve(phase2Root, relPath), 'utf8');

const AUDIT_READ_FALSE_PATTERN = /(match \/audit_logs\/\{entryId\}\s*\{\s*)allow read: if false;/;

function loadBaselineSources() {
  return {
    rulesSource: readRepoFile('firestore.rules'),
    consentSource: readRepoFile('src/server/platform/consentEngine.ts'),
    serverFiles: collectServerAuditLogFiles(phase2Root),
  };
}

function mutateServerFile(baselineFiles, relPath, mutateFn, label) {
  let matched = false;
  const updated = baselineFiles.map((entry) => {
    if (entry.path !== relPath) return entry;
    matched = true;
    const nextSource = mutateFn(entry.source);
    assert.notEqual(nextSource, entry.source, `[${label}] mutation on ${relPath} did not change source`);
    return { ...entry, source: nextSource };
  });
  assert.equal(matched, true, `[${label}] target file ${relPath} not found in serverFiles`);
  return updated;
}

function assertSemanticServerFailure(relPath, mutateFn, expectedPattern, label) {
  const baseline = loadBaselineSources();
  const mutatedFiles = mutateServerFile(baseline.serverFiles, relPath, mutateFn, label);
  const result = inspectAuditLogImmutability({ ...baseline, serverFiles: mutatedFiles });
  assert.equal(result.ok, false, `[${label}] expected failure but got ok=true`);
  assert.equal(
    result.violations.some((v) => /parse failure|parse error/i.test(v)),
    false,
    `[${label}] failed due to accidental parse error instead of semantic invariant: ${result.violations.join('; ')}`,
  );
  assert.ok(
    result.violations.some((v) => expectedPattern.test(v)),
    `[${label}] expected violation matching ${expectedPattern}, got: ${result.violations.join('; ')}`,
  );
}

function mutateAuditReadRule(baseRules, replacement) {
  const mutated = baseRules.replace(AUDIT_READ_FALSE_PATTERN, `$1${replacement}`);
  assert.notEqual(mutated, baseRules, `Fixture mutation did not change baseline for: ${replacement}`);
  return mutated;
}

function assertSemanticRulesFailure(mutated, baseline, expectedPattern, label) {
  assert.notEqual(mutated, baseline, `[${label}] fixture mutation must differ from baseline`);
  const result = inspectAuditLogsRuleBoundary(mutated);
  assert.equal(result.ok, false, `[${label}] expected failure but got ok=true`);
  assert.equal(
    result.violations.some((v) => /parse failure/i.test(v)),
    false,
    `[${label}] failed due to accidental parse failure instead of semantic invariant: ${result.violations.join('; ')}`,
  );
  assert.ok(
    result.violations.some((v) => expectedPattern.test(v)),
    `[${label}] expected violation matching ${expectedPattern}, got: ${result.violations.join('; ')}`,
  );
}

function assertRulesParseFailure(mutated, baseline, expectedPattern, label) {
  assert.notEqual(mutated, baseline, `[${label}] fixture mutation must differ from baseline`);
  const result = inspectAuditLogsRuleBoundary(mutated);
  assert.equal(result.ok, false, `[${label}] expected parse failure but got ok=true`);
  assert.ok(
    result.violations.some((v) => /parse failure/i.test(v) && expectedPattern.test(v)),
    `[${label}] expected parse failure matching ${expectedPattern}, got: ${result.violations.join('; ')}`,
  );
}

test('positive: checked-in repository baseline passes all audit-log immutability, rules, and full server AST checks', () => {
  const result = inspectAuditLogImmutability(loadBaselineSources());
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
  assert.equal(result.rulesVersion, '2');
  assert.ok(result.inspectedServerFiles >= 100, `Expected >=100 inspected server/Functions TS files, got ${result.inspectedServerFiles}`);
});

test('positive: handles escaped quotes, comment-like strings, allowlisted email_verified, hyphenated paths, subtraction, and parenthesized (false) [F-P4/R-6]', () => {
  const rules = `
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /my-notes-v1/{noteId} {
      // Single-line comment mentioning allow read: if true;
      /* Block comment mentioning request.auth.token.admin */
      allow read: if request.auth != null
        && request.auth.token.email_verified == true
        && resource.data.ratio == (1 / resource.data.a - resource.data.b)
        && resource.data.note == 'ok // not a comment /* still string */ \\'quoted\\'';
      allow write: if false;
    }
    match /audit_logs/{entryId} {
      allow read: if ((false));
      allow create, update, delete: if (false);
    }
  }
}
`;
  const result = inspectAuditLogsRuleBoundary(rules);
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
  assert.equal(result.auditMatchCount, 1);
});

test('positive: accepts emulator-validated literal (default) database path syntax [F-P5/R-6]', () => {
  const base = loadBaselineSources().rulesSource;
  const withDefaultDb = base.replace(
    'match /databases/{database}/documents {',
    'match /databases/(default)/documents {',
  );
  assert.notEqual(withDefaultDb, base);
  const result = inspectAuditLogsRuleBoundary(withDefaultDb);
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
});

test('positive: lexer separates subtraction operator from identifiers [R-6]', () => {
  const tokens = tokenizeFirestoreRules('1 / a - b');
  assert.deepEqual(
    tokens.map((t) => `${t.type}:${t.value}`),
    ['number:1', 'punct:/', 'ident:a', 'punct:-', 'ident:b'],
  );
});

test('positive: importing check-audit-log-immutability.mjs does not execute CLI side effects', () => {
  const output = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "await import('./scripts/check-audit-log-immutability.mjs');"],
    { cwd: phase2Root, encoding: 'utf8' },
  );
  assert.equal(output.trim(), '');
});

test('negative [F-P1]: rejects request.auth.token.get(...) and nested firebase.get(...) on any collection', () => {
  const base = loadBaselineSources().rulesSource;
  const tokenGet = base.replace(
    'allow read: if isOwner(userId);',
    "allow read: if isOwner(userId) || request.auth.token.get('admin', false) == true;",
  );
  assertSemanticRulesFailure(tokenGet, base, /forbidden method\/index\/chained access.*token\.get\(/, 'F-P1 token.get');

  const nestedGet = base.replace(
    'allow read: if isOwner(userId);',
    "allow read: if isOwner(userId) || request.auth.token.firebase.get('admin', false) == true;",
  );
  assertSemanticRulesFailure(nestedGet, base, /forbidden method\/index\/chained access.*firebase\.get\(/, 'F-P1 firebase.get');
});

test('negative [F-P2]: rejects local aliasing and helper-passing of request.auth.token, request.auth, and request', () => {
  const base = loadBaselineSources().rulesSource;

  const tokenAlias = base.replace(
    'function istGast() {',
    'function sneak() { let t = request.auth.token; return t.admin == true; }\n    function istGast() {',
  );
  assertSemanticRulesFailure(tokenAlias, base, /forbidden bare\/aliased\/passed reference to "request\.auth\.token"/, 'F-P2 let t = token');

  const tokenPassed = base.replace(
    'function istGast() {',
    'function checkMap(m) { return m.admin == true; }\n    function sneak() { return checkMap(request.auth.token); }\n    function istGast() {',
  );
  assertSemanticRulesFailure(tokenPassed, base, /forbidden bare\/aliased\/passed reference to "request\.auth\.token"/, 'F-P2 fn(token)');

  const authAlias = base.replace(
    'function istGast() {',
    'function sneak() { let a = request.auth; return a.token.admin == true; }\n    function istGast() {',
  );
  assertSemanticRulesFailure(authAlias, base, /forbidden bare, aliased, or non-allowlisted access on "request\.auth"/, 'F-P2 let a = request.auth');

  const reqAlias = base.replace(
    'function istGast() {',
    'function sneak() { let r = request; return r.auth.token.admin == true; }\n    function istGast() {',
  );
  assertSemanticRulesFailure(reqAlias, base, /forbidden bare, aliased, or bracket access on "request"/, 'F-P2 let r = request');
});

test('negative [F-P3]: rejects permissive allow directly inside root match /databases/{database}/documents', () => {
  const base = loadBaselineSources().rulesSource;
  const rootAllow = base.replace(
    'match /databases/{database}/documents {',
    'match /databases/{database}/documents {\n    allow read: if request.auth != null;',
  );
  assertSemanticRulesFailure(rootAllow, base, /root match "\/databases\/\{database\}\/documents" must not declare permissive allow read/, 'F-P3 root allow');
});

test('negative [F-P4 non-literal]: rejects logically non-literal false expressions on audit_logs', () => {
  const base = loadBaselineSources().rulesSource;
  for (const expr of ['!true', '(!true)', '(false) || true', 'false || false']) {
    const mutated = mutateAuditReadRule(base, `allow read: if ${expr};`);
    assertSemanticRulesFailure(mutated, base, /allow read on audit_logs must be strictly "if false;"/, `non-literal ${expr}`);
  }
});

test('negative [F-P5 invalid paren segment]: fails closed on non-default parenthesized path segments', () => {
  const base = loadBaselineSources().rulesSource;
  const badDb = base.replace(
    'match /databases/{database}/documents {',
    'match /databases/(other)/documents {',
  );
  assertRulesParseFailure(badDb, base, /Unsupported path segment token "\("/, 'invalid (other) db');

  const nonDbDefault = base.replace(
    'match /users/{userId} {',
    'match /users/(default) {',
  );
  assertRulesParseFailure(nonDbDefault, base, /Unsupported path segment token "\("/, '(default) outside databases');
});

test('negative [F-P6]: rejects specific document match /audit_logs/a1 bypassing audit_logs isolation', () => {
  const base = loadBaselineSources().rulesSource;
  const specificDoc = base.replace(
    'match /consent_audit_log/{entryId}',
    'match /audit_logs/a1 {\n      allow read: if request.auth != null;\n    }\n    match /consent_audit_log/{entryId}',
  );
  assertSemanticRulesFailure(specificDoc, base, /overlapping match "\/audit_logs\/a1" can bypass or shadow audit_logs isolation/, 'F-P6 /audit_logs/a1');
});

test('negative [F-P7]: rejects CEL map introspection methods keys(), values(), size(), diff() on request.auth.token', () => {
  const base = loadBaselineSources().rulesSource;
  const cases = [
    ["request.auth.token.keys().hasAny(['admin'])", /token\.keys\(/],
    ["'admin' in request.auth.token.values()", /token\.values\(/],
    ['request.auth.token.size() > 0', /token\.size\(/],
    ['request.auth.token.diff(resource.data).affectedKeys().size() > 0', /token\.diff\(/],
  ];
  for (const [expr, pattern] of cases) {
    const mutated = base.replace(
      'allow read: if isOwner(userId);',
      `allow read: if isOwner(userId) || ${expr};`,
    );
    assertSemanticRulesFailure(mutated, base, pattern, `F-P7 ${expr}`);
  }
});

test('negative [R-2 allowlist]: rejects non-allowlisted paths including firebase.admin, bare firebase, boolean/bracket claims, membership, dynamic indexing, and forbidden helpers', () => {
  const base = loadBaselineSources().rulesSource;

  for (const claim of ['admin', 'super_admin', 'trust_safety', 'moderator', 'support', 'finance', 'role', 'roles']) {
    const mutated = mutateAuditReadRule(base, `allow read: if request.auth.token.${claim} == true;`);
    assertSemanticRulesFailure(mutated, base, new RegExp(`non-allowlisted JWT token path "request\\.auth\\.token\\.${claim}"`), `bool claim ${claim}`);
  }

  const firebaseAdmin = base.replace(
    'allow read: if isOwner(userId);',
    'allow read: if isOwner(userId) || request.auth.token.firebase.admin == true;',
  );
  assertSemanticRulesFailure(firebaseAdmin, base, /non-allowlisted JWT token path "request\.auth\.token\.firebase\.admin"/, 'firebase.admin');

  const bareFirebase = base.replace(
    'function istGast() {',
    'function sneak() { let fb = request.auth.token.firebase; return fb != null; }\n    function istGast() {',
  );
  assertSemanticRulesFailure(bareFirebase, base, /non-allowlisted JWT token path "request\.auth\.token\.firebase"/, 'bare firebase');

  const variants = [
    ["allow read: if 'admin' in request.auth.token['roles'];", /forbidden bracket\/dynamic access on "request\.auth\.token\[\.\.\.\]"/],
    ['allow read: if request.auth.token["admin"] == true;', /forbidden bracket\/dynamic access on "request\.auth\.token\[\.\.\.\]"/],
    ["allow read: if 'admin' in request.auth.token;", /forbidden membership check on "request\.auth\.token"/],
    ['allow read: if request.auth.token[fieldName] == true;', /forbidden bracket\/dynamic access on "request\.auth\.token\[\.\.\.\]"/],
  ];
  for (const [replacement, pattern] of variants) {
    const mutated = mutateAuditReadRule(base, replacement);
    assertSemanticRulesFailure(mutated, base, pattern, replacement);
  }

  const helperReintroduced = base.replace(
    'function istGast() {',
    'function isPrivilegedClaim() { return false; }\n    function istGast() {',
  );
  assertSemanticRulesFailure(helperReintroduced, base, /forbidden JWT-RBAC helper function "isPrivilegedClaim"/, 'forbidden helper');
});

test('negative: rejects OR-combined allow get, allow list, or bare allow read alongside allow read: if false', () => {
  const base = loadBaselineSources().rulesSource;
  assertSemanticRulesFailure(
    mutateAuditReadRule(base, 'allow read: if false;\n      allow get: if request.auth != null;'),
    base,
    /allow get on audit_logs must be strictly "if false;"/,
    'OR allow get',
  );
  assertSemanticRulesFailure(
    mutateAuditReadRule(base, 'allow read: if false;\n      allow list: if request.auth != null;'),
    base,
    /allow list on audit_logs must be strictly "if false;"/,
    'OR allow list',
  );
  assertSemanticRulesFailure(
    mutateAuditReadRule(base, 'allow read: if false;\n      allow read;'),
    base,
    /allow read on audit_logs must be strictly "if false;"/,
    'bare allow read',
  );
});

test('negative: rejects duplicate match /audit_logs/{entryId} blocks', () => {
  const base = loadBaselineSources().rulesSource;
  const duplicated = base.replace(
    'match /consent_audit_log/{entryId}',
    'match /audit_logs/{otherId} {\n      allow read: if request.auth != null;\n    }\n    match /consent_audit_log/{entryId}',
  );
  assertSemanticRulesFailure(duplicated, base, /duplicate match \/audit_logs\/\{\.\.\.\} blocks detected/, 'duplicate audit_logs');
});

test('negative: rejects collection-group and recursive wildcard rules overlapping audit_logs (v2 and v1)', () => {
  const base = loadBaselineSources().rulesSource;
  const collectionGroupV2 = base.replace(
    'match /consent_audit_log/{entryId}',
    'match /{path=**}/audit_logs/{id} {\n      allow read: if request.auth != null;\n    }\n    match /consent_audit_log/{entryId}',
  );
  const recursiveWildcard = base.replace(
    'match /consent_audit_log/{entryId}',
    'match /{document=**} {\n      allow read: if request.auth != null;\n    }\n    match /consent_audit_log/{entryId}',
  );
  const topLevelSingleWildcard = base.replace(
    'match /consent_audit_log/{entryId}',
    'match /{col}/{docId} {\n      allow read: if request.auth != null;\n    }\n    match /consent_audit_log/{entryId}',
  );
  const collectionGroupV1 = collectionGroupV2.replace("rules_version = '2';", "rules_version = '1';");

  assertSemanticRulesFailure(collectionGroupV2, base, /overlapping match "\{path=\*\*\}\/audit_logs\/\{id\}"|overlapping match "\/\S*audit_logs/, 'collection-group v2');
  assertSemanticRulesFailure(recursiveWildcard, base, /overlapping match "\/\S*document=\*\*/, 'recursive wildcard');
  assertSemanticRulesFailure(topLevelSingleWildcard, base, /overlapping match "\/\{col\}\/\{docId\}"/, 'top-level wildcard');
  assertSemanticRulesFailure(collectionGroupV1, base, /overlapping match "\/\S*audit_logs/, 'collection-group v1');
  assert.equal(parseFirestoreRules(collectionGroupV1).rulesVersion, '1');
});

test('negative: rejects nested subcollection rules inside match /audit_logs/{entryId}', () => {
  const base = loadBaselineSources().rulesSource;
  const nestedSub = base.replace(
    /(match \/audit_logs\/\{entryId\}\s*\{[\s\S]*?allow create, update, delete: if false;)(\r?\n\s*\})/,
    '$1\n      match /details/{detailId} { allow read: if request.auth != null; }$2',
  );
  assertSemanticRulesFailure(nestedSub, base, /overlapping match "\/audit_logs\/\{entryId\}\/details\/\{detailId\}"/, 'nested subcollection');
});

test('negative: rejects block-commented fake allow read: if false', () => {
  const base = loadBaselineSources().rulesSource;
  const blockCommented = mutateAuditReadRule(
    base,
    '/* allow read: if false; */\n      allow read: if request.auth != null;',
  );
  assertSemanticRulesFailure(blockCommented, base, /allow read on audit_logs must be strictly "if false;"/, 'block-commented false');
});

test('negative: fails closed with parse error on unbalanced braces, unterminated comments/strings, and malformed allow statements', () => {
  const base = loadBaselineSources().rulesSource;
  const cases = [
    [base + '\n}\n', /Unexpected top-level token "\}"/, 'trailing closing brace'],
    [base.slice(0, base.lastIndexOf('}')), /Unclosed service cloud\.firestore block/, 'missing closing brace'],
    [mutateAuditReadRule(base, '/* unterminated block comment\n allow read: if false;'), /Unterminated block comment/, 'unterminated block comment'],
    [base.replace("rules_version = '2';", "rules_version = '2;"), /Unterminated string literal/, 'unterminated string'],
    [mutateAuditReadRule(base, 'allow read: if false'), /Missing ";" before ("allow"|"\}")/, 'missing semicolon'],
    [mutateAuditReadRule(base, 'allow bogusOp: if false;'), /Invalid allow operation "bogusOp"/, 'invalid allow op'],
  ];
  for (const [broken, pattern, label] of cases) {
    assertRulesParseFailure(broken, base, pattern, label);
  }
});

test('positive [M-2 Art. 17]: permits narrowly bounded legacy userId deletion in trustAndSafety.ts alongside strict appendAuditLog writer', () => {
  const minimalServerFiles = [
    { path: 'src/server/platform/auditLog.ts', source: readRepoFile('src/server/platform/auditLog.ts') },
    { path: 'src/server/routes/auditLogs.ts', source: readRepoFile('src/server/routes/auditLogs.ts') },
    { path: 'src/server/trustAndSafety.ts', source: readRepoFile('src/server/trustAndSafety.ts') },
  ];
  const result = inspectServerAuditLogMutationBoundary(minimalServerFiles);
  assert.equal(result.ok, true, `Unexpected violations: ${result.violations.join('; ')}`);
  assert.equal(result.inspectedFiles, 3);
});

test('negative [M-2 Art. 17]: rejects unbounded deletion, actorPseudonym deletion, updates, aliasing, or extra audit_logs access in trustAndSafety.ts', () => {
  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));",
      "await loescheAbfrage(db.collection('audit_logs'));",
    ),
    /Art\. 17 audit_logs exception must be strictly bounded to \.where\('userId', '==', meineUid\)/,
    'M-2 unbounded audit_logs delete',
  );

  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));",
      "await loescheAbfrage(db.collection('audit_logs').where('actorPseudonym', '==', meineUid));",
    ),
    /Art\. 17 audit_logs exception must be strictly bounded to \.where\('userId', '==', meineUid\)/,
    'M-2 actorPseudonym deletion',
  );

  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));",
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '!=', ''));",
    ),
    /Art\. 17 audit_logs exception must be strictly bounded to \.where\('userId', '==', meineUid\)/,
    'M-2 non-equality operator',
  );

  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));",
      "const col = db.collection('audit_logs');\n    await loescheAbfrage(col.where('userId', '==', meineUid));",
    ),
    /Art\. 17 audit_logs exception must be strictly bounded to \.where\('userId', '==', meineUid\)/,
    'M-2 aliased collection in trustAndSafety.ts',
  );

  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));",
      "await loescheAbfrage(db.collection('audit_logs').where('userId', '==', meineUid));\n    await db.collection('audit_logs').doc('x').update({ type: 'tampered' });",
    ),
    /multiple \(2\) audit_logs references found/,
    'M-2 extra update in trustAndSafety.ts',
  );

  assertSemanticServerFailure(
    'src/server/trustAndSafety.ts',
    (src) => src.replace(
      'export async function handleReport(',
      "async function sneakAudit() { await getFirestore().collection('audit_logs').doc('x').delete(); }\nvoid sneakAudit;\nexport async function handleReport(",
    ),
    /audit_logs access outside purgeAccountData is forbidden/,
    'M-2 audit_logs access outside purgeAccountData',
  );
});

test('negative [M-2 server-wide]: rejects direct, aliased, batch, doc-path, concat, join, and variable-indirected audit_logs mutations across all other server/Functions files', () => {
  assertSemanticServerFailure(
    'src/server/accountDeletion.ts',
    (src) => src + "\nexport async function badDelete(db: { collection: (n: string) => { doc: (id: string) => { delete: () => Promise<void> } } }) { await db.collection('audit_logs').doc('x').delete(); }\n",
    /src\/server\/accountDeletion\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 direct delete in accountDeletion.ts',
  );

  assertSemanticServerFailure(
    'src/server/messages.ts',
    (src) => src + "\nexport async function badBatch(db: any) { const col = db.collection('audit_logs'); const b = db.batch(); b.delete(col.doc('x')); await b.commit(); }\n",
    /src\/server\/messages\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 aliased batch delete in messages.ts',
  );

  assertSemanticServerFailure(
    'src/server/passwordReset.ts',
    (src) => src + "\nexport async function badDoc(db: any) { await db.doc('audit_logs/entry-1').update({ type: 'x' }); }\n",
    /src\/server\/passwordReset\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 shorthand doc() update in passwordReset.ts',
  );

  assertSemanticServerFailure(
    'src/server/messages.ts',
    (src) => src + "\nexport async function badConcat(db: any) { await db.collection('audit' + '_logs').doc('x').delete(); }\n",
    /src\/server\/messages\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 concat obfuscation in messages.ts',
  );

  assertSemanticServerFailure(
    'functions/src/retention.ts',
    (src) => src + "\nexport async function badJoin(db: any) { await db.collection(['audit', 'logs'].join('_')).doc('x').delete(); }\n",
    /functions\/src\/retention\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 array-join obfuscation in functions/src/retention.ts',
  );

  assertSemanticServerFailure(
    'functions/src/retention.ts',
    (src) => src + "\nexport async function badVar(db: any) { const target = 'audit_logs'; await db.collection(target).doc('x').delete(); }\n",
    /functions\/src\/retention\.ts: direct "audit_logs" collection\/document reference is forbidden/,
    'M-2 variable indirection in functions/src/retention.ts',
  );
});

test('negative [M-2 central writer]: enforces append-only schema and create-only writes in auditLog.ts and fails closed on malformed TypeScript', () => {
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace('ref.create(payload)', 'ref.set(payload)'),
    /forbidden Firestore mutator property "\.set"|central append-only audit writer missing/,
    'M-2 ref.set replaces ref.create',
  );

  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace('actorPseudonym: z.string().regex(/^[a-f0-9]{64}$/),', 'actorPseudonym: z.string().regex(/^[a-f0-9]{64}$/), userId: z.string(),'),
    /auditEventSchema must never persist a raw userId field/,
    'M-2 raw userId added to auditEventSchema',
  );

  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace('return ref.id;', 'await ref.delete(); return ref.id;'),
    /forbidden Firestore mutator property "\.delete"/,
    'M-2 ref.delete in auditLog.ts',
  );

  const baseline = loadBaselineSources();
  const brokenTs = mutateServerFile(
    baseline.serverFiles,
    'src/server/messages.ts',
    (src) => src + '\nexport function brokenSyntax( {\n',
    'M-2 malformed TS',
  );
  const parseRes = inspectAuditLogImmutability({ ...baseline, serverFiles: brokenTs });
  assert.equal(parseRes.ok, false);
  assert.ok(
    parseRes.violations.some((v) => /TypeScript parse error/.test(v)),
    `Expected TypeScript parse error, got: ${parseRes.violations.join('; ')}`,
  );
});

test('negative [PC-1]: enforces symbol-resolved auditEventSchema.parse(...) -> ref.create(payload) binding in auditLog.ts', () => {
  // 1. Exact previously reported M2_1_bypass_schema_parse mutation (unused parse + raw object literal)
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'await ref.create(payload);',
      'void payload;\n  await ref.create({ userId: input.actorUid, type: input.type });',
    ),
    /appendAuditLog ref\.create\(\.\.\.\) must pass the exact const binding initialized by auditEventSchema\.parse/,
    'PC-1 M2_1_bypass_schema_parse raw literal',
  );

  // 2. Parse stored in payload, but a different variable passed to ref.create(other)
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'await ref.create(payload);',
      'void payload;\n  const unvalidated = { userId: input.actorUid, type: input.type };\n  await ref.create(unvalidated);',
    ),
    /appendAuditLog ref\.create\(\.\.\.\) argument "unvalidated" must be initialized directly by auditEventSchema\.parse/,
    'PC-1 unrelated variable passed to ref.create',
  );

  // 3. Unused schema parse statement followed by direct unvalidated create
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'const payload = auditEventSchema.parse({',
      'auditEventSchema.parse({',
    ).replace(
      'await ref.create(payload);',
      'await ref.create({ userId: input.actorUid });',
    ),
    /appendAuditLog ref\.create\(\.\.\.\) must pass the exact const binding initialized by auditEventSchema\.parse/,
    'PC-1 unused schema parse + unvalidated create',
  );

  // 4. Reassigned non-const payload binding
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'const payload = auditEventSchema.parse({',
      'let payload: Record<string, unknown> = auditEventSchema.parse({',
    ).replace(
      'await ref.create(payload);',
      'payload = { userId: input.actorUid };\n  await ref.create(payload);',
    ),
    /appendAuditLog payload binding passed to ref\.create\(\.\.\.\) must be declared const/,
    'PC-1 reassigned let payload binding',
  );

  // 5. Block-shadowed const payload (same identifier text, different symbol)
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'await ref.create(payload);',
      'void payload;\n  {\n    const payload = { userId: input.actorUid };\n    await ref.create(payload);\n  }',
    ),
    /appendAuditLog ref\.create\(\.\.\.\) argument "payload" must be initialized directly by auditEventSchema\.parse/,
    'PC-1 block-shadowed payload symbol',
  );

  // 6. Shadowed auditEventSchema inside appendAuditLog (same identifier text, different symbol)
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'const payload = auditEventSchema.parse({',
      'const auditEventSchema = { parse: (v: unknown) => v };\n  const payload = auditEventSchema.parse({',
    ),
    /appendAuditLog ref\.create\(\.\.\.\) argument "payload" must be initialized directly by auditEventSchema\.parse/,
    'PC-1 shadowed auditEventSchema symbol',
  );

  // 7. In-place mutation of validated payload before ref.create(payload)
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'await ref.create(payload);',
      'Object.assign(payload, { userId: input.actorUid });\n  await ref.create(payload);',
    ),
    /validated audit payload binding "payload" must not be mutated via Object\.assign/,
    'PC-1 in-place Object.assign payload mutation',
  );

  // 8. Additional unvalidated ref.create(...) call
  assertSemanticServerFailure(
    'src/server/platform/auditLog.ts',
    (src) => src.replace(
      'await ref.create(payload);',
      'await ref.create(payload);\n  await firestore.collection(\'audit_logs\').doc().create({ userId: input.actorUid });',
    ),
    /expected exactly 1 validated ref\.create\(\.\.\.\) call in central audit writer \(found 2\)/,
    'PC-1 additional unvalidated create call',
  );

  // 9. Malformed TypeScript inside auditLog.ts fails closed with TypeScript parse error
  const baseline = loadBaselineSources();
  const brokenAuditLog = mutateServerFile(
    baseline.serverFiles,
    'src/server/platform/auditLog.ts',
    (src) => src + '\nexport async function broken( {\n',
    'PC-1 malformed TS in auditLog.ts',
  );
  const parseRes = inspectAuditLogImmutability({ ...baseline, serverFiles: brokenAuditLog });
  assert.equal(parseRes.ok, false);
  assert.ok(
    parseRes.violations.some((v) => /TypeScript parse error/.test(v)),
    `Expected TypeScript parse error in auditLog.ts, got: ${parseRes.violations.join('; ')}`,
  );
});
