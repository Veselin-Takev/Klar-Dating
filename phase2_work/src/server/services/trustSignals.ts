export type NameMatchStatus = 'match' | 'partial' | 'mismatch' | 'unavailable';

export interface TrustSignals {
  nameMatchStatus: NameMatchStatus;
  evaluatedAt: string;
}

function normalizeName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100) return null;
  const normalized = trimmed
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return normalized || null;
}

/**
 * Compares a verified Firebase ID-token name claim with the registered profile
 * name. This is a soft signal only: callers must never use it to deny access.
 */
export function evaluateSsoNamePlausibility(
  ssoName: unknown,
  registeredDisplayName: unknown,
  evaluatedAt: Date = new Date(),
): TrustSignals {
  const verifiedName = normalizeName(ssoName);
  const registeredName = normalizeName(registeredDisplayName);

  if (!verifiedName || !registeredName) {
    return { nameMatchStatus: 'unavailable', evaluatedAt: evaluatedAt.toISOString() };
  }
  if (verifiedName === registeredName) {
    return { nameMatchStatus: 'match', evaluatedAt: evaluatedAt.toISOString() };
  }

  const verifiedTokens = new Set(verifiedName.split(' '));
  const registeredTokens = registeredName.split(' ');
  const hasSharedToken = registeredTokens.some(token => verifiedTokens.has(token));

  return {
    nameMatchStatus: hasSharedToken ? 'partial' : 'mismatch',
    evaluatedAt: evaluatedAt.toISOString(),
  };
}

export function isTrustSignalsUiEnabled(value: string | undefined): boolean {
  return value === 'true';
}
