export type CompatibilityDimensionKey =
  | 'values'
  | 'relationshipGoals'
  | 'lifestyle'
  | 'communication'
  | 'interests'
  | 'boundaries'
  | 'availability'
  | 'music';

export interface CompatibilityDimension {
  dimension: CompatibilityDimensionKey;
  overlap: number | null;
}

export interface CompatibilityExplanation {
  score: number;
  coverage: number;
  dimensions: CompatibilityDimension[];
}

export function explainCompatibility(
  userInterests: string[] = [],
  candidateInterests: string[] = [],
  userValues: string[] = [],
  candidateValues: string[] = [],
): CompatibilityExplanation {
  const overlapPct = (a: string[], b: string[]): number | null => {
    if (!a.length || !b.length) return null;
    const setA = new Set(a.map((v) => v.trim().toLowerCase()));
    const setB = new Set(b.map((v) => v.trim().toLowerCase()));
    const union = new Set([...setA, ...setB]);
    if (union.size === 0) return null;
    let shared = 0;
    for (const item of setA) {
      if (setB.has(item)) shared += 1;
    }
    return Math.round((shared / union.size) * 100);
  };

  const interestsOverlap = overlapPct(userInterests, candidateInterests);
  const valuesOverlap = overlapPct(userValues, candidateValues);

  const dimensions: CompatibilityDimension[] = [
    { dimension: 'values', overlap: valuesOverlap },
    { dimension: 'interests', overlap: interestsOverlap },
  ];

  const available = dimensions.filter((d) => d.overlap !== null);
  const score = available.length > 0
    ? Math.round(available.reduce((acc, d) => acc + (d.overlap ?? 0), 0) / available.length)
    : 0;
  const coverage = Math.round((available.length / dimensions.length) * 100);

  return { score, coverage, dimensions };
}
