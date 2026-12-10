export interface MatchProfile {
  id: string;
  name: string;
  matchScore: number;
  interests: string[];
}

function isMatchProfile(item: unknown): item is MatchProfile {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return typeof r.id === 'string'
    && typeof r.name === 'string'
    && typeof r.matchScore === 'number'
    && Number.isFinite(r.matchScore)
    && Array.isArray(r.interests)
    && r.interests.every(entry => typeof entry === 'string');
}

export async function fetchMatchesSafe(): Promise<{ profiles: MatchProfile[]; isOfflineFallback: boolean }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch('/api/matches', { signal: controller.signal });

    if (!response.ok) {
      throw new Error(`Server antwortete mit Status ${response.status}`);
    }

    const text = await response.text();
    const data: unknown = text ? JSON.parse(text) : {};
    const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    const rawList = Array.isArray(record.profiles)
      ? record.profiles
      : Array.isArray(record.matches)
        ? record.matches
        : [];
    return { profiles: rawList.filter(isMatchProfile), isOfflineFallback: false };
  } catch (error) {
    console.warn("Netzwerkfehler oder API-Ausfall beim Matching. liefere keine synthetischen Profile aus:", error);
    return { profiles: [], isOfflineFallback: true };
  } finally {
    clearTimeout(timeoutId);
  }
}
