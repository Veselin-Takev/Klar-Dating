const cache = new Map<string, { value: unknown; expiresAt: number }>();

export const CostOptimizationService = {
  get<T>(key: string): T | null {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      cache.delete(key);
      return null;
    }
    return entry.value as T;
  },
  set(key: string, value: unknown, ttlMs = 5 * 60 * 1000): void {
    cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  },
  clearCache(): void {
    cache.clear();
  },
};
