import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateAccessibilityManualEvidence,
  type AccessibilityDeploymentEnvironment,
} from '../src/server/platform/accessibilityEvidence';

const allowedEnvironments: readonly AccessibilityDeploymentEnvironment[] = [
  'preview', 'staging', 'production',
];
const requiredFlags = [
  '--evidence-path',
  '--expected-build-sha',
  '--expected-environment',
  '--approved-evidence-hosts',
  '--evidence-not-before',
  '--evidence-not-after',
] as const;
const isoDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-](\d{2}):(\d{2}))$/;
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;

export type AccessibilityEvidenceCliOptions = {
  evidencePath: string;
  expectedBuildSha: string;
  expectedEnvironment: AccessibilityDeploymentEnvironment;
  approvedEvidenceHosts: string[];
  evidenceNotBefore: string;
  evidenceNotAfter: string;
};

function isStrictIsoDateTime(value: string): boolean {
  const match = isoDateTimePattern.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText, zone, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number((fractionText ?? '').padEnd(3, '0') || '0');
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  if (zone !== 'Z' && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59)) return false;
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));
  return calendar.getUTCFullYear() === year &&
    calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day &&
    calendar.getUTCHours() === hour &&
    calendar.getUTCMinutes() === minute &&
    calendar.getUTCSeconds() === second &&
    calendar.getUTCMilliseconds() === millisecond &&
    Number.isFinite(Date.parse(value));
}

export function parseCliArguments(args: string[]): AccessibilityEvidenceCliOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]!;
    if (!(requiredFlags as readonly string[]).includes(flag)) {
      throw new Error('Unknown argument: ' + flag + '. ' + usage());
    }
    if (values.has(flag)) throw new Error('Duplicate argument: ' + flag);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing value for ' + flag);
    values.set(flag, value);
    index += 1;
  }

  const missing = requiredFlags.filter(flag => !values.has(flag));
  if (missing.length > 0) {
    throw new Error('Missing required arguments: ' + missing.join(', ') + '. ' + usage());
  }

  const evidencePath = values.get('--evidence-path')!.trim();
  const expectedBuildSha = values.get('--expected-build-sha')!.trim();
  const expectedEnvironment = values.get('--expected-environment')!.trim();
  const hostsValue = values.get('--approved-evidence-hosts')!;
  const evidenceNotBefore = values.get('--evidence-not-before')!.trim();
  const evidenceNotAfter = values.get('--evidence-not-after')!.trim();

  if (!evidencePath) throw new Error('--evidence-path must not be empty');
  if (!/^[0-9a-f]{40}$/.test(expectedBuildSha)) {
    throw new Error('--expected-build-sha must be a full 40-character lowercase Git SHA');
  }
  if (!allowedEnvironments.includes(expectedEnvironment as AccessibilityDeploymentEnvironment)) {
    throw new Error('--expected-environment must be preview, staging, or production');
  }

  const approvedEvidenceHosts = hostsValue.split(',').map(host => host.trim());
  if (
    approvedEvidenceHosts.length === 0 ||
    approvedEvidenceHosts.some(host => !host || host === '*' || host.includes('*') || !hostnamePattern.test(host))
  ) {
    throw new Error('--approved-evidence-hosts must be a comma-separated list of exact hostnames; wildcards are not allowed');
  }

  if (!isStrictIsoDateTime(evidenceNotBefore)) {
    throw new Error('--evidence-not-before must be a valid ISO date/time with timezone');
  }
  if (!isStrictIsoDateTime(evidenceNotAfter)) {
    throw new Error('--evidence-not-after must be a valid ISO date/time with timezone');
  }
  if (Date.parse(evidenceNotBefore) > Date.parse(evidenceNotAfter)) {
    throw new Error('--evidence-not-before must not be after --evidence-not-after');
  }

  return {
    evidencePath,
    expectedBuildSha,
    expectedEnvironment: expectedEnvironment as AccessibilityDeploymentEnvironment,
    approvedEvidenceHosts,
    evidenceNotBefore,
    evidenceNotAfter,
  };
}

function usage(): string {
  return 'Usage: bun run scripts/validate-accessibility-evidence.ts ' +
    '--evidence-path <file> --expected-build-sha <40-char-sha> ' +
    '--expected-environment <preview|staging|production> ' +
    '--approved-evidence-hosts <host[,host...]> ' +
    '--evidence-not-before <ISO-8601-with-timezone> ' +
    '--evidence-not-after <ISO-8601-with-timezone>';
}

export function resolveEvidenceFilePath(
  evidencePath: string,
  initCwd = process.env.INIT_CWD,
  fallbackCwd = process.cwd(),
): string {
  const invocationCwd = initCwd?.trim() || fallbackCwd;
  return resolve(invocationCwd, evidencePath);
}

async function main(args = process.argv.slice(2)): Promise<void> {
  const options = parseCliArguments(args);
  const raw = await readFile(resolveEvidenceFilePath(options.evidencePath), 'utf8');
  const evidence: unknown = JSON.parse(raw);
  const result = validateAccessibilityManualEvidence(
    evidence,
    options.expectedBuildSha,
    options.expectedEnvironment,
    options.approvedEvidenceHosts,
    options.evidenceNotBefore,
    options.evidenceNotAfter,
  );
  if (!result.passed) {
    for (const error of result.errors) console.error('- ' + error);
    process.exitCode = 1;
    return;
  }
  if (options.expectedEnvironment === 'preview') {
    console.log('Preview accessibility evidence validated for the preview context only; it cannot satisfy staging, production, or release approval.');
  } else {
    console.log('Manual accessibility evidence is complete for the declared scope, exact build, and expected deployment environment.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
