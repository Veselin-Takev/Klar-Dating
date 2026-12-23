export type AccessibilityCheckStatus = 'pass' | 'fail' | 'not_tested';
export type AccessibilityDeploymentEnvironment = 'preview' | 'staging' | 'production';

export type AccessibilityManualEvidence = {
  schemaVersion: 2;
  standard: 'WCAG 2.2 AA';
  buildSha: string;
  environment: AccessibilityDeploymentEnvironment;
  evaluatedAt: string;
  scope: { product: string; environments: string[]; flows: string[] };
  reviewer: { name: string; role: string };
  implementer: { name: string };
  checks: Array<{
    area: 'keyboard' | 'screen_reader' | 'reflow_zoom' | 'visual' | 'motion' | 'input' | 'cognitive';
    status: AccessibilityCheckStatus;
    environments: string[];
    notes: string;
    evidenceLinks: string[];
  }>;
  findings: Array<{
    id: string;
    severity: 'blocker' | 'high' | 'medium' | 'low';
    status: 'open' | 'fixed' | 'accepted';
    description: string;
  }>;
  conclusion: 'pass' | 'fail' | 'incomplete';
};

const requiredAreas = [
  'keyboard', 'screen_reader', 'reflow_zoom', 'visual', 'motion', 'input', 'cognitive',
] as const;

const allowedEnvironments: readonly AccessibilityDeploymentEnvironment[] = [
  'preview', 'staging', 'production',
];

const isoDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-](\d{2}):(\d{2}))$/;
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;

function parseStrictIsoDateTime(value: unknown): number {
  if (typeof value !== 'string') return Number.NaN;
  const match = isoDateTimePattern.exec(value);
  if (!match) return Number.NaN;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText, zone, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number((fractionText ?? '').padEnd(3, '0') || '0');

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return Number.NaN;
  if (zone !== 'Z' && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59)) return Number.NaN;

  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day ||
    calendar.getUTCHours() !== hour ||
    calendar.getUTCMinutes() !== minute ||
    calendar.getUTCSeconds() !== second ||
    calendar.getUTCMilliseconds() !== millisecond
  ) return Number.NaN;

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isApprovedHostname(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() &&
    value !== '*' && !value.includes('*') && hostnamePattern.test(value);
}

export function validateAccessibilityManualEvidence(
  value: unknown,
  expectedBuildSha: string,
  expectedEnvironment: AccessibilityDeploymentEnvironment,
  approvedEvidenceHosts: string[],
  evidenceNotBefore: string,
  evidenceNotAfter: string,
) {
  const errors: string[] = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { passed: false, errors: ['Evidence must be an object'] };
  }
  const evidence = value as Partial<AccessibilityManualEvidence> & Record<string, unknown>;

  if (evidence.schemaVersion !== 2) errors.push('schemaVersion must be 2');
  if (evidence.standard !== 'WCAG 2.2 AA') errors.push('standard must be WCAG 2.2 AA');
  if (!allowedEnvironments.includes(evidence.environment as AccessibilityDeploymentEnvironment)) {
    errors.push('environment must be preview, staging, or production');
  }
  if (!allowedEnvironments.includes(expectedEnvironment)) {
    errors.push('expectedEnvironment must be preview, staging, or production');
  } else if (evidence.environment !== expectedEnvironment) {
    errors.push('environment must match the trusted evaluation environment');
  }
  if (Object.prototype.hasOwnProperty.call(evidence, 'productionApproved')) {
    errors.push('productionApproved must not be supplied by accessibility evidence');
  }

  if (!/^[0-9a-f]{40}$/.test(String(evidence.buildSha ?? ''))) {
    errors.push('buildSha must be a full 40-character lowercase Git SHA');
  }
  if (!/^[0-9a-f]{40}$/.test(expectedBuildSha)) {
    errors.push('expectedBuildSha must be a full 40-character lowercase Git SHA');
  } else if (evidence.buildSha !== expectedBuildSha) {
    errors.push('buildSha must match the exact evaluated build');
  }

  const evaluatedMs = parseStrictIsoDateTime(evidence.evaluatedAt);
  const notBeforeMs = parseStrictIsoDateTime(evidenceNotBefore);
  const notAfterMs = parseStrictIsoDateTime(evidenceNotAfter);
  if (!Number.isFinite(evaluatedMs)) errors.push('evaluatedAt must be a strict ISO date/time with timezone');
  if (!Number.isFinite(notBeforeMs)) errors.push('evidenceNotBefore must be a strict ISO date/time with timezone');
  if (!Number.isFinite(notAfterMs)) errors.push('evidenceNotAfter must be a strict ISO date/time with timezone');
  if (Number.isFinite(notBeforeMs) && Number.isFinite(notAfterMs) && notBeforeMs > notAfterMs) {
    errors.push('evidenceNotBefore must not be after evidenceNotAfter');
  }
  if (Number.isFinite(evaluatedMs) && Number.isFinite(notBeforeMs) && evaluatedMs < notBeforeMs) {
    errors.push('evaluatedAt must not predate evidenceNotBefore');
  }
  if (Number.isFinite(evaluatedMs) && Number.isFinite(notAfterMs) && evaluatedMs > notAfterMs) {
    errors.push('evaluatedAt must not be after evidenceNotAfter');
  }

  const scope = evidence.scope;
  if (!scope?.product?.trim()) errors.push('scope.product is required');
  if (!Array.isArray(scope?.environments) || scope.environments.length === 0) {
    errors.push('scope.environments must not be empty');
  }
  if (!Array.isArray(scope?.flows) || scope.flows.length === 0) {
    errors.push('scope.flows must not be empty');
  }

  const reviewerName = evidence.reviewer?.name?.trim();
  const reviewerRole = evidence.reviewer?.role?.trim();
  const implementerName = evidence.implementer?.name?.trim();
  if (!reviewerName || !reviewerRole) errors.push('reviewer name and role are required');
  if (!implementerName) errors.push('implementer name is required to verify independent review');
  if (reviewerName && implementerName && reviewerName.toLowerCase() === implementerName.toLowerCase()) {
    errors.push('critical-journey reviewer must be independent from the implementer');
  }

  const approvedHosts = new Set<string>();
  if (!Array.isArray(approvedEvidenceHosts)) {
    errors.push('approvedEvidenceHosts must be a non-empty list of exact hostnames');
  } else {
    for (const host of approvedEvidenceHosts) {
      if (!isApprovedHostname(host)) {
        errors.push('approvedEvidenceHosts entries must be exact hostnames without wildcards, schemes, or paths');
      } else {
        approvedHosts.add(host.toLowerCase());
      }
    }
  }
  if (approvedHosts.size === 0) errors.push('at least one approved evidence host is required');

  const rawChecks: unknown[] = Array.isArray(evidence.checks) ? evidence.checks : [];
  const checkByArea = new Map<string, Record<string, unknown>>();
  for (const rawCheck of rawChecks) {
    if (!rawCheck || typeof rawCheck !== 'object' || Array.isArray(rawCheck)) {
      errors.push('manual check entries must be objects');
      continue;
    }
    const check = rawCheck as Record<string, unknown>;
    const area = typeof check.area === 'string' ? check.area : '';
    if (!requiredAreas.includes(area as typeof requiredAreas[number])) {
      errors.push('unsupported manual check area: ' + (area || 'missing'));
      continue;
    }
    if (checkByArea.has(area)) {
      errors.push('duplicate manual check area: ' + area);
      continue;
    }
    checkByArea.set(area, check);
  }

  for (const area of requiredAreas) {
    const check = checkByArea.get(area);
    if (!check) {
      errors.push('missing manual check area: ' + area);
      continue;
    }
    if (check.status !== 'pass') errors.push('manual check must pass before release: ' + area);
    if (!Array.isArray(check.environments) || check.environments.length === 0) {
      errors.push('manual check environments missing: ' + area);
    }
    if (typeof check.notes !== 'string' || !check.notes.trim()) errors.push('manual check notes missing: ' + area);

    if (!Array.isArray(check.evidenceLinks) || check.evidenceLinks.length === 0) {
      errors.push('manual check evidence link missing: ' + area);
      continue;
    }
    for (const link of check.evidenceLinks) {
      if (typeof link !== 'string') {
        errors.push('accessibility evidence link must be a URL string: ' + area);
        continue;
      }
      try {
        const url = new URL(link);
        if (url.protocol !== 'https:') errors.push('accessibility evidence links must use https: ' + link);
        else if (!approvedHosts.has(url.hostname.toLowerCase())) {
          errors.push('accessibility evidence link host is not an approved evidence source: ' + url.hostname);
        }
      } catch {
        errors.push('accessibility evidence link is invalid: ' + link);
      }
    }
  }

  const findings = Array.isArray(evidence.findings) ? evidence.findings : [];
  for (const finding of findings) {
    if (!finding?.id?.trim() || !finding?.description?.trim()) {
      errors.push('findings require id and description');
    }
    if ((finding.severity === 'blocker' || finding.severity === 'high') && finding.status !== 'fixed') {
      errors.push('open/accepted blocker or high finding prevents release: ' + (finding.id || 'unknown'));
    }
  }

  if (evidence.conclusion !== 'pass') errors.push('conclusion must be pass before release');

  return { passed: errors.length === 0, errors };
}
