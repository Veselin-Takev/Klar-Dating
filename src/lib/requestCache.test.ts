import { describe, expect, it } from 'vitest';
import { createScopedRequestCache } from './requestCache';

describe('createScopedRequestCache', () => {
  it('coalesces concurrent in-flight requests and reuses TTL cache within window', async () => {
    let calls = 0;
    let clock = 1_000;
    const resolvers: Array<(value: string[]) => void> = [];

    const cache = createScopedRequestCache(
      () =>
        new Promise<string[]>((resolve) => {
          calls += 1;
          resolvers.push(resolve);
        }),
      () => 'user-a',
      10_000,
      () => clock,
    );

    const p1 = cache.get();
    const p2 = cache.get();
    const p3 = cache.get();
    expect(calls).toBe(1);

    resolvers.shift()?.(['plan-1']);
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toEqual(['plan-1']);
    expect(r2).toEqual(['plan-1']);
    expect(r3).toEqual(['plan-1']);

    clock += 5_000;
    expect(await cache.get()).toEqual(['plan-1']);
    expect(calls).toBe(1);

    clock += 6_000;
    const p5 = cache.get();
    expect(calls).toBe(2);
    resolvers.shift()?.(['plan-2']);
    expect(await p5).toEqual(['plan-2']);
  });

  it('isolates cache entries across user scopes and respects invalidation', async () => {
    let calls = 0;
    let activeUser = 'user-a';

    const cache = createScopedRequestCache(
      async () => {
        calls += 1;
        return [`${activeUser}-${calls}`];
      },
      () => activeUser,
      10_000,
      () => 1_000,
    );

    expect(await cache.get()).toEqual(['user-a-1']);
    expect(await cache.get()).toEqual(['user-a-1']);
    expect(calls).toBe(1);

    activeUser = 'user-b';
    expect(await cache.get()).toEqual(['user-b-2']);
    expect(calls).toBe(2);

    cache.invalidate();
    expect(await cache.get()).toEqual(['user-b-3']);
    expect(calls).toBe(3);
  });
});
