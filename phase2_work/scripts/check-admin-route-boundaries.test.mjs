import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectAdminRouteBoundaries } from './check-admin-route-boundaries.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = {
  serverSource: readFileSync(path.join(root, 'server.ts'), 'utf8'),
  complianceStorageSource: readFileSync(path.join(root, 'src/server/routes/complianceStorage.ts'), 'utf8'),
  verificationDeletionHoldSource: readFileSync(path.join(root, 'src/server/routes/verificationDeletionHold.ts'), 'utf8'),
};

function inspect(overrides = {}) {
  return inspectAdminRouteBoundaries({ ...baseline, ...overrides });
}

function expectViolation(overrides, message) {
  const violations = inspect(overrides);
  assert.ok(violations.length > 0, message);
}

test('the checked-in admin route and exact exception baseline passes', () => {
  assert.deepEqual(inspect(), []);
});

for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  test('rejects an unguarded app.' + method + ' route below /api/admin', () => {
    const serverSource = baseline.serverSource
      + '\napp.' + method + "('/api/admin/unprotected', (_req, res) => res.send('unsafe'));\n";
    expectViolation({ serverSource }, 'unguarded app.' + method + ' route must fail closed');
  });
}

test('rejects an unguarded app.use router mount below /api/admin', () => {
  const serverSource = baseline.serverSource + "\napp.use('/api/admin', createUnreviewedAdminRouter());\n";
  expectViolation({ serverSource }, 'unreviewed /api/admin router mount must fail closed');
});

test('rejects removal of the purge HMAC verification call', () => {
  const complianceStorageSource = baseline.complianceStorageSource.replace(
    'if (!validComplianceRequest(body,',
    'if (validComplianceRequest(body,',
  );
  expectViolation({ complianceStorageSource }, 'missing HMAC gate must fail closed');
});

test('rejects removal of the production purge 503 interlock', () => {
  const block = [
    "    if (process.env.NODE_ENV === 'production' || !deps.getBucket) {",
    "      return res.status(503).json({ code: 'verification_storage_purge_p0_fencing_unverified' });",
    '    }',
  ].join('\n');
  const complianceStorageSource = baseline.complianceStorageSource.replace(block, '');
  assert.notEqual(complianceStorageSource, baseline.complianceStorageSource, 'test fixture must remove the exact interlock');
  expectViolation({ complianceStorageSource }, 'missing production hard-stop must fail closed');
});

test('rejects removal of the hold authorizeHoldField call', () => {
  const verificationDeletionHoldSource = baseline.verificationDeletionHoldSource.replace(
    'if (!(await authorizeHoldField(req, res, selectedField))) return;',
    'if (false) return;',
  );
  expectViolation({ verificationDeletionHoldSource }, 'missing field authorization must fail closed');
});

test('rejects Firestore or GCS access before hold field authorization', () => {
  const verificationDeletionHoldSource = baseline.verificationDeletionHoldSource.replace(
    'const selectedField = holdField as VerificationDeletionHoldField;',
    'deps.getDb();\\n    const selectedField = holdField as VerificationDeletionHoldField;',
  );
  expectViolation({ verificationDeletionHoldSource }, 'pre-authorization storage access must fail closed');
});

test('rejects adding the hold endpoint to the public allowlist', () => {
  const serverSource = baseline.serverSource.replace(
    '"/api/admin/purge-verification-storage",',
    '"/api/admin/purge-verification-storage",\n    "/api/admin/verification-deletion/hold",',
  );
  expectViolation({ serverSource }, 'hold endpoint must not become public');
});

test('rejects a broad /api/admin public allowlist entry', () => {
  const serverSource = baseline.serverSource.replace(
    '"/api/admin/purge-verification-storage",',
    '"/api/admin",\n    "/api/admin/purge-verification-storage",',
  );
  expectViolation({ serverSource }, 'the admin prefix must never be public');
});
