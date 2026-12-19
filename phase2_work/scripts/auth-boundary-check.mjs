import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'server.ts'), 'utf8');
const middleware = readFileSync(join(root, 'src/core/auth/authMiddleware.ts'), 'utf8');
const requireAuth = readFileSync(join(root, 'src/server/middleware/requireAuth.ts'), 'utf8');

function check(server, core, extracted) {
  const fixture = mkdtempSync(join(tmpdir(), 'klar-auth-boundary-'));
  try {
    mkdirSync(join(fixture, 'src/core/auth'), { recursive: true });
    mkdirSync(join(fixture, 'src/server/middleware'), { recursive: true });
    writeFileSync(join(fixture, 'server.ts'), server);
    writeFileSync(join(fixture, 'src/core/auth/authMiddleware.ts'), core);
    writeFileSync(join(fixture, 'src/server/middleware/requireAuth.ts'), extracted);
    return spawnSync(
      process.execPath,
      [join(root, 'scripts/check-auth-boundary.mjs')],
      { cwd: fixture, encoding: 'utf8', timeout: 10000 },
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

test('both committed authentication middleware paths satisfy revocation policy', () => {
  assert.ok(requireAuth.includes('verifyIdToken(idToken, true)'));
  assert.ok(middleware.includes('verifyIdToken(token, true)'));
  const result = check(source, middleware, requireAuth);
  assert.equal(result.status, 0, result.stderr);
});

for (const mode of ['requireAuth', 'core']) {
  test(`rejects disabled revocation checking in ${mode}`, () => {
    const core = mode === 'core'
      ? middleware.replace('verifyIdToken(token, true)', 'verifyIdToken(token, false)')
      : middleware;
    const extracted = mode === 'requireAuth'
      ? requireAuth.replace('verifyIdToken(idToken, true)', 'verifyIdToken(idToken, false)')
      : requireAuth;
    const result = check(source, core, extracted);
    assert.equal(result.status, 1, result.stdout);
  });
}

test('rejects signature-only verification with the default argument', () => {
  const result = check(
    source,
    middleware,
    requireAuth.replace('verifyIdToken(idToken, true)', 'verifyIdToken(idToken)'),
  );
  assert.equal(result.status, 1, result.stdout);
});