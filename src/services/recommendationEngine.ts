import type { Profile } from '../data';
import { calculateMatchScore } from './matchScore';

const interactionWeights = new Map<string, number>();

export function recordInteraction(
  profile: Pick<Profile, 'id' | 'interests'>,
  interaction: 'like' | 'pass' | 'superlike' | 'chat' | string,
): void {
  const delta = interaction === 'pass' ? -1 : interaction === 'superlike' || interaction === 'chat' ? 3 : 2;
  for (const interest of profile.interests || []) {
    const key = interest.trim().toLowerCase();
    interactionWeights.set(key, (interactionWeights.get(key) ?? 0) + delta);
  }
}

export function sortProfilesByRecommendation(
  profiles: Profile[],
  userInterests: string[] = [],
  mustHaveInterests: string[] = [],
): Profile[] {
  const mustHaveSet = new Set(mustHaveInterests.map((i) => i.trim().toLowerCase()));
  return [...profiles].sort((a, b) => {
    const scoreOf = (p: Profile) => {
      const base = calculateMatchScore(userInterests, p.interests);
      const mustHaves = (p.interests || []).filter((i) => mustHaveSet.has(i.trim().toLowerCase())).length;
      const affinity = (p.interests || []).reduce(
        (acc, i) => acc + (interactionWeights.get(i.trim().toLowerCase()) ?? 0),
        0,
      );
      return base + mustHaves * 15 + affinity * 2;
    };
    return scoreOf(b) - scoreOf(a);
  });
}
