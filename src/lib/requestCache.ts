interface CacheEntry<T> {
  key: string;
  expiresAt: number;
  value: T;
}

interface InflightEntry<T> {
  key: string;
  promise: Promise<T>;
}

const DEFAULT_TTL_MS = 10_000;

export function createScopedRequestCache<T>(
  loader: () => Promise<T>,
  getScopeKey: () => string,
  ttlMs: number = DEFAULT_TTL_MS,
  now: () => number = () => Date.now(),
) {
  let cached: CacheEntry<T> | null = null;
  let inflight: InflightEntry<T> | null = null;

  const get = (forceRefresh = false): Promise<T> => {
    const scopeKey = getScopeKey();
    if (!forceRefresh && cached && cached.key === scopeKey && cached.expiresAt > now()) {
      return Promise.resolve(cached.value);
    }
    if (!forceRefresh && inflight && inflight.key === scopeKey) {
      return inflight.promise;
    }

    const requestPromise = loader().then(
      (result) => {
        if (getScopeKey() === scopeKey) {
          cached = { key: scopeKey, expiresAt: now() + ttlMs, value: result };
        }
        if (inflight?.promise === requestPromise) {
          inflight = null;
        }
        return result;
      },
      (error) => {
        if (inflight?.promise === requestPromise) {
          inflight = null;
        }
        throw error;
      },
    );

    inflight = { key: scopeKey, promise: requestPromise };
    return requestPromise;
  };

  const invalidate = () => {
    cached = null;
    inflight = null;
  };

  return { get, invalidate };
}
