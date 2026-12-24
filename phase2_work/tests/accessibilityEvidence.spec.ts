import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  validateAccessibilityManualEvidence,
  type AccessibilityDeploymentEnvironment,
  type AccessibilityManualEvidence,
} from '../src/server/platform/accessibilityEvidence';
import { resolveEvidenceFilePath } from '../scripts/validate-accessibility-evidence';

const buildSha = 'a'.repeat(40);
const evidenceNotBefore = '2026-09-29T00:00:00Z';
const evidenceNotAfter = '2026-09-29T23:59:59Z';
const phase2Root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = resolve(phase2Root, 'scripts/validate-accessibility-evidence.ts');

function validate(
  evidence: unknown,
  expectedBuildSha = buildSha,
  expectedEnvironment: AccessibilityDeploymentEnvironment = 'staging',
  approvedHosts = ['evidence.invalid'],
  notBefore = evidenceNotBefore,
  notAfter = evidenceNotAfter,
) {
  return validateAccessibilityManualEvidence(
    evidence,
    expectedBuildSha,
    expectedEnvironment,
    approvedHosts,
    notBefore,
    notAfter,
  );
}

function validEvidence(environment: AccessibilityDeploymentEnvironment = 'staging'): AccessibilityManualEvidence {
  return {
    schemaVersion: 2,
    standard: 'WCAG 2.2 AA',
    buildSha,
    environment,
    evaluatedAt: '2026-09-29T18:00:00Z',
    scope: { product: 'Klar web app', environments: ['Chrome + NVDA'], flows: ['chat'] },
    reviewer: { name: 'Reviewer', role: 'Accessibility specialist' },
    implementer: { name: 'Implementer' },
    checks: ['keyboard', 'screen_reader', 'reflow_zoom', 'visual', 'motion', 'input', 'cognitive'].map(area => ({
      area: area as AccessibilityManualEvidence['checks'][number]['area'],
      status: 'pass' as const,
      environments: ['test environment'],
      notes: 'Verified manually',
      evidenceLinks: ['https://evidence.invalid/item'],
    })),
    findings: [],
    conclusion: 'pass',
  };
}

function runCli(
  evidence: AccessibilityManualEvidence | Record<string, unknown>,
  overrides: Partial<{
    expectedBuildSha: string;
    expectedEnvironment: string;
    approvedEvidenceHosts: string;
    evidenceNotBefore: string;
    evidenceNotAfter: string;
  }> = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'klar-accessibility-evidence-'));
  const evidencePath = join(directory, 'evidence.json');
  const serializedEvidence = JSON.stringify(evidence);
  if (!serializedEvidence) throw new Error('Failed to serialize evidence test fixture');
  writeFileSync(evidencePath, serializedEvidence, 'utf8');
  const args = [
    '--evidence-path', evidencePath,
    '--expected-build-sha', overrides.expectedBuildSha ?? buildSha,
    '--expected-environment', overrides.expectedEnvironment ?? String(evidence.environment ?? 'staging'),
    '--approved-evidence-hosts', overrides.approvedEvidenceHosts ?? 'evidence.invalid',
    '--evidence-not-before', overrides.evidenceNotBefore ?? evidenceNotBefore,
    '--evidence-not-after', overrides.evidenceNotAfter ?? evidenceNotAfter,
  ];
  try {
    return spawnSync('bun', ['run', cliPath, ...args], {
      cwd: phase2Root,
      encoding: 'utf8',
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
}

describe('manual accessibility evidence validation', () => {
  it('accepts a complete independent manual record for staging', () => {
    expect(validate(validEvidence())).toEqual({ passed: true, errors: [] });
  });

  it('accepts a complete preview record only for the expected preview context', () => {
    const evidence = validEvidence('preview');
    expect(validate(evidence, buildSha, 'preview')).toEqual({ passed: true, errors: [] });
  });

  it.each(['staging', 'production'] as const)(
    'rejects preview evidence when the trusted expected environment is %s',
    expectedEnvironment => {
      const evidence = validEvidence('preview');
      const result = validate(evidence, buildSha, expectedEnvironment);
      expect(result.passed).toBe(false);
      expect(result.errors.join(' ')).toMatch(/match the trusted evaluation environment/i);
    },
  );

  it('rejects a schemaVersion mismatch', () => {
    const evidence = validEvidence();
    (evidence as { schemaVersion: number }).schemaVersion = 1;
    expect(validate(evidence).errors.join(' ')).toMatch(/schemaVersion must be 2/i);
  });

  it('rejects unsupported evidence and expected environments', () => {
    const evidence = validEvidence();
    (evidence as { environment: string }).environment = 'test';
    const result = validate(evidence, buildSha, 'test' as AccessibilityDeploymentEnvironment);
    expect(result.passed).toBe(false);
    expect(result.errors.join(' ')).toMatch(/environment must be preview, staging, or production/i);
    expect(result.errors.join(' ')).toMatch(/expectedEnvironment must be preview, staging, or production/i);
  });

  it('rejects attempts to provide production approval in the evidence payload', () => {
    const evidence = { ...validEvidence('preview'), productionApproved: true };
    expect(validate(evidence, buildSha, 'preview').errors.join(' ')).toMatch(/productionApproved must not be supplied/i);
  });

  it('rejects an evidence host that is not on the approved allowlist', () => {
    const evidence = validEvidence();
    evidence.checks[0]!.evidenceLinks = ['https://unapproved.invalid/item'];
    expect(validate(evidence).errors.join(' ')).toMatch(/not an approved evidence source/i);
  });

  it('rejects wildcard and malformed approved host entries', () => {
    const evidence = validEvidence();
    expect(validate(evidence, buildSha, 'staging', ['*']).errors.join(' ')).toMatch(/exact hostnames/i);
    expect(validate(evidence, buildSha, 'staging', ['https://evidence.invalid/path']).errors.join(' ')).toMatch(/exact hostnames/i);
  });

  it('rejects evidence evaluated before the allowed time window', () => {
    const evidence = validEvidence();
    const result = validate(evidence, buildSha, 'staging', ['evidence.invalid'], '2026-09-29T19:00:00Z', evidenceNotAfter);
    expect(result.errors.join(' ')).toMatch(/must not predate evidenceNotBefore/i);
  });

  it('rejects evidence evaluated after the allowed time window', () => {
    const evidence = validEvidence();
    const result = validate(evidence, buildSha, 'staging', ['evidence.invalid'], evidenceNotBefore, '2026-09-29T17:59:59Z');
    expect(result.errors.join(' ')).toMatch(/must not be after evidenceNotAfter/i);
  });

  it('rejects missing, invalid, or reversed time bounds', () => {
    const evidence = validEvidence();
    expect(validate(evidence, buildSha, 'staging', ['evidence.invalid'], '', evidenceNotAfter).errors.join(' '))
      .toMatch(/evidenceNotBefore must be a strict ISO date\/time/i);
    expect(validate(evidence, buildSha, 'staging', ['evidence.invalid'], '2026-09-31T00:00:00Z', evidenceNotAfter).errors.join(' '))
      .toMatch(/evidenceNotBefore must be a strict ISO date\/time/i);
    expect(validate(evidence, buildSha, 'staging', ['evidence.invalid'], evidenceNotAfter, evidenceNotBefore).errors.join(' '))
      .toMatch(/must not be after evidenceNotAfter/i);
  });

  it('rejects evidence for a different build SHA', () => {
    expect(validate(validEvidence(), 'b'.repeat(40)).errors.join(' ')).toMatch(/exact evaluated build/i);
  });

  it('rejects missing manual coverage even when conclusion says pass', () => {
    const evidence = validEvidence();
    evidence.checks = evidence.checks.filter(check => check.area !== 'screen_reader');
    const result = validate(evidence);
    expect(result.passed).toBe(false);
    expect(result.errors.join(' ')).toContain('screen_reader');
  });

  it('rejects duplicate manual areas', () => {
    const evidence = validEvidence();
    evidence.checks.push({ ...evidence.checks[0]! });
    expect(validate(evidence).errors.join(' ')).toMatch(/duplicate manual check area/i);
  });

  it('rejects self-review and missing implementer identity', () => {
    const evidence = validEvidence();
    evidence.reviewer.name = 'Same Person';
    evidence.implementer.name = 'Same Person';
    expect(validate(evidence).errors.join(' ')).toMatch(/independent/i);

    const missingImplementer = validEvidence();
    (missingImplementer as unknown as { implementer?: { name: string } }).implementer = undefined;
    expect(validate(missingImplementer).errors.join(' ')).toMatch(/implementer name is required/i);
  });

  it('rejects unresolved blocker/high findings', () => {
    const evidence = validEvidence();
    evidence.findings.push({ id: 'A11Y-1', severity: 'high', status: 'open', description: 'Keyboard trap' });
    expect(validate(evidence).passed).toBe(false);
  });

  it('rejects placeholder/incomplete matrix states', () => {
    const evidence = validEvidence();
    evidence.checks[0]!.status = 'not_tested';
    evidence.conclusion = 'incomplete';
    expect(validate(evidence).passed).toBe(false);
  });
});

describe('accessibility evidence CLI contract', () => {
  it('accepts all six required flags and validates a complete preview record', () => {
    const result = runCli(validEvidence('preview'));
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/preview context only/i);
  });

  it.each(['staging', 'production'] as const)(
    'fails closed when preview evidence is evaluated as %s',
    expectedEnvironment => {
      const result = runCli(validEvidence('preview'), { expectedEnvironment });
      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/trusted evaluation environment/i);
    },
  );

  it('fails with non-zero exit when required CLI flags are missing', () => {
    const result = spawnSync('bun', ['run', cliPath], { cwd: phase2Root, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Missing required arguments/i);
  });

  it('fails immediately for an unsupported expected environment', () => {
    const result = runCli(validEvidence(), { expectedEnvironment: 'qa' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/expected-environment must be preview, staging, or production/i);
  });

  it('fails closed for an unapproved evidence host and dates outside the trusted window', () => {
    const evidence = validEvidence();
    evidence.checks[0]!.evidenceLinks = ['https://unapproved.invalid/item'];
    const hostResult = runCli(evidence);
    expect(hostResult.status).not.toBe(0);
    expect(hostResult.stderr).toMatch(/not an approved evidence source/i);

    const earlyResult = runCli(validEvidence(), { evidenceNotBefore: '2026-09-29T19:00:00Z' });
    expect(earlyResult.status).not.toBe(0);
    expect(earlyResult.stderr).toMatch(/must not predate evidenceNotBefore/i);

    const lateResult = runCli(validEvidence(), { evidenceNotAfter: '2026-09-29T17:59:59Z' });
    expect(lateResult.status).not.toBe(0);
    expect(lateResult.stderr).toMatch(/must not be after evidenceNotAfter/i);
  });

  it('rejects missing hosts and wildcard host arguments', () => {
    const noHosts = runCli(validEvidence(), { approvedEvidenceHosts: '' });
    expect(noHosts.status).not.toBe(0);
    expect(noHosts.stderr).toMatch(/approved-evidence-hosts/i);

    const wildcard = runCli(validEvidence(), { approvedEvidenceHosts: '*' });
    expect(wildcard.status).not.toBe(0);
    expect(wildcard.stderr).toMatch(/wildcards are not allowed/i);
  });

  it('resolves relative evidence paths against INIT_CWD and falls back to cwd', () => {
    const repoDir = resolve(phase2Root, '..');
    expect(resolveEvidenceFilePath('phase2_work/ev.json', repoDir, phase2Root))
      .toBe(resolve(repoDir, 'phase2_work/ev.json'));
    expect(resolveEvidenceFilePath('ev.json', undefined, phase2Root))
      .toBe(resolve(phase2Root, 'ev.json'));
    expect(resolveEvidenceFilePath('ev.json', '   ', phase2Root))
      .toBe(resolve(phase2Root, 'ev.json'));
    const absPath = resolve(phase2Root, 'absolute-evidence.json');
    expect(resolveEvidenceFilePath(absPath, repoDir, phase2Root)).toBe(absPath);
  });

  it('resolves relative --evidence-path from INIT_CWD across repo-root, phase2_work, fallback, and absolute calls', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'klar-a11y-init-cwd-'));
    const fakeRepoRoot = join(tempRoot, 'repo');
    const fakePhase2Dir = join(fakeRepoRoot, 'phase2_work');
    const evidenceFile = join(fakePhase2Dir, 'evidence.json');
    mkdirSync(fakePhase2Dir, { recursive: true });
    writeFileSync(evidenceFile, JSON.stringify(validEvidence('preview')), 'utf8');

    const runWithEnv = (evidencePathArg: string, cwd: string, initCwd: string | undefined) => {
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (initCwd === undefined) {
        delete env.INIT_CWD;
      } else {
        env.INIT_CWD = initCwd;
      }
      return spawnSync('bun', [
        'run', cliPath,
        '--evidence-path', evidencePathArg,
        '--expected-build-sha', buildSha,
        '--expected-environment', 'preview',
        '--approved-evidence-hosts', 'evidence.invalid',
        '--evidence-not-before', evidenceNotBefore,
        '--evidence-not-after', evidenceNotAfter,
      ], { cwd, env, encoding: 'utf8' });
    };

    try {
      // 1. Called from repo root while script process runs inside phase2_work
      const fromRoot = runWithEnv('phase2_work/evidence.json', fakePhase2Dir, fakeRepoRoot);
      expect(fromRoot.error).toBeUndefined();
      expect(fromRoot.status).toBe(0);

      // 2. Called from phase2_work while script process runs at repo root
      const fromPhase2 = runWithEnv('evidence.json', fakeRepoRoot, fakePhase2Dir);
      expect(fromPhase2.error).toBeUndefined();
      expect(fromPhase2.status).toBe(0);

      // 3. INIT_CWD unset falls back to process.cwd()
      const withoutInitCwd = runWithEnv('evidence.json', fakePhase2Dir, undefined);
      expect(withoutInitCwd.error).toBeUndefined();
      expect(withoutInitCwd.status).toBe(0);

      // 4. Blank/whitespace INIT_CWD falls back to process.cwd()
      const blankInitCwd = runWithEnv('evidence.json', fakePhase2Dir, '   ');
      expect(blankInitCwd.error).toBeUndefined();
      expect(blankInitCwd.status).toBe(0);

      // 5. Absolute path stays absolute regardless of INIT_CWD
      const absoluteCall = runWithEnv(evidenceFile, fakeRepoRoot, tempRoot);
      expect(absoluteCall.error).toBeUndefined();
      expect(absoluteCall.status).toBe(0);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
