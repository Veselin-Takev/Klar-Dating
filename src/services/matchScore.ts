const normalize = (value: string): string => value.trim().toLocaleLowerCase('de-DE');

export function isInterestShared(interest: string, userInterests: string[] = []): boolean {
  const target = normalize(interest);
  if (!target) return false;
  return userInterests.some((item) => normalize(item) === target);
}

export function calculateMatchScore(
  userInterests: string[] = [],
  candidateInterests: string[] = [],
): number {
  const setA = new Set(userInterests.map(normalize).filter(Boolean));
  const setB = new Set(candidateInterests.map(normalize).filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 50;
  let shared = 0;
  for (const item of setA) {
    if (setB.has(item)) shared += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union > 0 ? shared / union : 0;
  return Math.min(100, Math.max(25, Math.round(40 + jaccard * 60)));
}

export interface DeepMatchResult {
  score: number;
  isDeepMatch: boolean;
  sharedValues: string[];
  noGoConflict: boolean;
}

export function calculateDeepMatch(
  userValues: string[] = [],
  userTraits: string[] = [],
  candidateValues: string[] = [],
  candidateTraits: string[] = [],
  userNoGos: string[] = [],
  strictness: number | 'strict' | 'moderate' | 'flexible' | string = 'moderate',
): DeepMatchResult {
  const normUserValues = new Set(userValues.map(normalize).filter(Boolean));
  const normCandidateValues = (candidateValues || []).map(normalize).filter(Boolean);
  const sharedValues = normCandidateValues.filter((v) => normUserValues.has(v));

  const normUserTraits = new Set(userTraits.map(normalize).filter(Boolean));
  const sharedTraits = (candidateTraits || []).filter((t) => normUserTraits.has(normalize(t)));

  const candidateAll = new Set([...normCandidateValues, ...(candidateTraits || []).map(normalize)]);
  const noGoConflict = (userNoGos || []).some((n) => candidateAll.has(normalize(n)));

  const baseScore = Math.min(100, sharedValues.length * 25 + sharedTraits.length * 15);
  const isStrict = strictness === 'strict' || (typeof strictness === 'number' && strictness >= 70);
  const penalty = noGoConflict ? (isStrict ? 60 : 25) : 0;
  const score = Math.max(0, baseScore - penalty);
  const isDeepMatch = !noGoConflict && (sharedValues.length >= 2 || score >= 75);

  return { score, isDeepMatch, sharedValues, noGoConflict };
}
