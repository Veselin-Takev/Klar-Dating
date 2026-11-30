#!/usr/bin/env node
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const checkerSrc = readFileSync(join(root, 'scripts/check-retention-config.mjs'), 'utf8');

function runWithMutation(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'klar-retention-config-'));
  try {
    for (const rel of [
      'scripts/configure-retention.sh',
      'docs/DATA_RETENTION.md',
      'src/server/messages.ts',
      'functions/src/archiveInactiveChats.ts',
      'src/server/verification/diditKyc.ts',
      'functions/src/deleteExpiredPhotos.ts',
      'functions/src/purgeVerificationStorage.ts',
      'src/server/routes/complianceStorage.ts',
      'src/server/platform/storageRetentionEngine.ts',
    ]) {
      cpSync(join(root, rel), join(dir, rel), { recursive: true });
    }
    mutate(dir);
    const checkerPath = join(dir, 'scripts/check-retention-config.mjs');
    writeFileSync(checkerPath, checkerSrc, 'utf8');
    return spawnSync(process.execPath, [checkerPath], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10000,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const baseline = runWithMutation(() => {});
assert.equal(baseline.status, 0, `Expected baseline PASS, got stderr=${baseline.stderr}`);

const mutations = [
  ['missing retention revision guard', dir => {
    const p = join(dir, 'scripts/configure-retention.sh');
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll('KLAR_RETENTION_MATRIX_REVISION_APPROVED', 'UNAPPROVED_REV'), 'utf8');
  }],
  ['missing purge endpoint in cron', dir => {
    const p = join(dir, 'functions/src/purgeVerificationStorage.ts');
    writeFileSync(p, readFileSync(p, 'utf8').replace('/api/admin/purge-verification-storage', '/api/admin/other'), 'utf8');
  }],
  ['missing 30-day retention constant in engine', dir => {
    const p = join(dir, 'src/server/platform/storageRetentionEngine.ts');
    writeFileSync(p, readFileSync(p, 'utf8').replace('DEFAULT_VERIFICATION_RETENTION_DAYS = 30', 'DEFAULT_VERIFICATION_RETENTION_DAYS = 999'), 'utf8');
  }],
];

for (const [label, mutate] of mutations) {
  const res = runWithMutation(mutate);
  assert.notEqual(res.status, 0, `Expected fail-closed rejection for: ${label}`);
}

console.log(`PASS: check-retention-config baseline + ${mutations.length} fail-closed mutations`);