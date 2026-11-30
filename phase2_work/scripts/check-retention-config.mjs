#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const script = readFileSync('scripts/configure-retention.sh', 'utf8');
const docs = readFileSync('docs/DATA_RETENTION.md', 'utf8');
const messageWriter = readFileSync('src/server/messages.ts', 'utf8');
const archiveWorker = readFileSync('functions/src/archiveInactiveChats.ts', 'utf8');
const kycWriter = readFileSync('src/server/verification/diditKyc.ts', 'utf8');
const photoCron = readFileSync('functions/src/deleteExpiredPhotos.ts', 'utf8');
const purgeCron = readFileSync('functions/src/purgeVerificationStorage.ts', 'utf8');
const complianceStorage = readFileSync('src/server/routes/complianceStorage.ts', 'utf8');
const retentionEngine = readFileSync('src/server/platform/storageRetentionEngine.ts', 'utf8');

const required = [
  'messages',
  'archived_messages',
  'ki_zwischenspeicher',
  'age_attempts',
  'kyc_events',
  'deletion_log',
  'funnel_events',
  'ai_budget',
  'account_deletions',
];

const groupsMatch = script.match(/groups=\(\s*([\s\S]*?)\s*\)/);
const configured = new Set(
  (groupsMatch?.[1] ?? '')
    .split(/\s+/)
    .map(x => x.trim())
    .filter(Boolean)
);

const missingScript = required.filter(x => !configured.has(x));
const missingDocs = required.filter(x => !docs.includes(`/${x}`));

const sourceViolations = [];
if (!messageWriter.includes('expiresAt: new Date(Date.now() + 90 * 86400_000)')) {
  sourceViolations.push('messages writer does not set the 90-day expiresAt');
}
if (!archiveWorker.includes("collection('archived_messages')") || !archiveWorker.includes('...message.data()')) {
  sourceViolations.push('archival does not preserve the message expiresAt');
}
if (!kycWriter.includes('kyc_events') || !kycWriter.includes('30 * 86400_000')) {
  sourceViolations.push('kyc_events writer does not set the 30-day expiresAt');
}
if (photoCron.includes('deleteExpiredPhotoPage') || photoCron.includes("prefix: 'verification/'")) {
  sourceViolations.push('legacy photo cron still uses creation-age scanning or deleteExpiredPhotoPage');
}
if (!purgeCron.includes('/api/admin/purge-verification-storage')) {
  sourceViolations.push('decision-based verification photo purge cron is missing target endpoint');
}
if (!complianceStorage.includes('executeVerificationRetentionBatch') || !complianceStorage.includes('isVerificationArtifactExpired')) {
  sourceViolations.push('complianceStorage route does not wire decision-based retention engine');
}
if (!retentionEngine.includes('DEFAULT_VERIFICATION_RETENTION_DAYS = 30') || !retentionEngine.includes('calculateVerificationRetentionExpiry')) {
  sourceViolations.push('storageRetentionEngine does not enforce 30-day decision-based retention calculation');
}

if (missingScript.length || missingDocs.length || sourceViolations.length) {
  console.error('FAIL retention config:', { missingScript, missingDocs, sourceViolations });
  process.exit(1);
}

if (
  !script.includes('KLAR_CONFIRM_RETENTION') ||
  !script.includes('KLAR_RETENTION_MATRIX_REVISION_APPROVED') ||
  !script.includes('set -euo pipefail')
) {
  console.error('FAIL retention confirmation guard');
  process.exit(1);
}

console.log(`PASS retention config (${configured.size} configured groups; decision-based photo retention & writers verified)`);