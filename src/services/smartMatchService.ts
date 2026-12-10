import type { Profile } from '../data';
import { calculateMatchScore } from './matchScore';
import { getUserStorageItem } from '../lib/userScopedStorage';

export function isSmartMatchEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return getUserStorageItem('klar_smart_match_enabled') !== 'false';
  } catch {
    return true;
  }
}

export function checkNewProfilesForSmartMatches(
  profiles: Profile[],
  userInterests: string[],
  notifiedIds: Set<string>,
  threshold = 90,
): Profile[] {
  return profiles.filter(
    (p) => !notifiedIds.has(p.id) && calculateMatchScore(userInterests, p.interests) >= threshold,
  );
}
