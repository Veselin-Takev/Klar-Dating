import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ProfileWriteConfirmationAbortedError,
  ProfileWriteConfirmationTimeoutError,
  omitUndefinedFields,
  profileContainsExpectedFields,
  waitForServerConfirmedProfileSnapshot,
  type ProfileSnapshotLike,
} from '../src/lib/profileWriteConfirmation';

describe('profile write confirmation helpers', () => {
  it('omits only undefined top-level fields and preserves explicit null values', () => {
    expect(omitUndefinedFields({
      interests: ['Musik'],
      musicPreferences: undefined,
      photoURL: null,
    })).toEqual({
      interests: ['Musik'],
      photoURL: null,
    });
  });

  it('confirms only the fields written by the current update', () => {
    expect(profileContainsExpectedFields(
      {
        uid: 'user-1',
        interests: ['Musik', 'Reisen'],
        musicPreferences: {
          genres: ['Jazz'],
          concertGoer: true,
          playingInstrument: false,
        },
        updatedAt: 'later-write',
      },
      {
        interests: ['Musik', 'Reisen'],
        musicPreferences: {
          playingInstrument: false,
          concertGoer: true,
          genres: ['Jazz'],
        },
      },
    )).toBe(true);
  });

  it('fails closed when a written field differs on the server', () => {
    expect(profileContainsExpectedFields(
      {
        interests: ['Musik'],
        musicPreferences: {
          genres: ['Jazz'],
          concertGoer: false,
          playingInstrument: false,
        },
      },
      {
        interests: ['Musik'],
        musicPreferences: {
          genres: ['Jazz'],
          concertGoer: true,
          playingInstrument: false,
        },
      },
    )).toBe(false);
  });

  it('does not treat extra nested fields as the exact persisted value', () => {
    expect(profileContainsExpectedFields(
      {
        musicPreferences: {
          genres: ['Jazz'],
          concertGoer: true,
          playingInstrument: false,
          unexpected: true,
        },
      },
      {
        musicPreferences: {
          genres: ['Jazz'],
          concertGoer: true,
          playingInstrument: false,
        },
      },
    )).toBe(false);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const makeSnapshot = (
  data: Record<string, unknown>,
  metadata: { hasPendingWrites: boolean; fromCache: boolean },
  exists = true,
): ProfileSnapshotLike => ({
  exists: () => exists,
  data: () => (exists ? data : undefined),
  metadata,
});

describe('waitForServerConfirmedProfileSnapshot', () => {
  it('returns immediately without subscribing when the initial snapshot is already server-confirmed', async () => {
    const subscribe = vi.fn(() => vi.fn());
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: false, fromCache: false });

    const confirmed = await waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      subscribe,
      isCurrent: () => true,
    });

    expect(confirmed).toBe(initial);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('waits for a clean server snapshot without requiring a second write and cleans up', async () => {
    let emitNext!: (snap: ProfileSnapshotLike) => void;
    const unsubscribe = vi.fn();
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: false });
    const clean = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: false, fromCache: false });

    const waitPromise = waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      isCurrent: () => true,
      timeoutMs: 5_000,
      subscribe: (onNext) => {
        emitNext = onNext;
        return unsubscribe;
      },
    });

    emitNext(makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: true }));
    emitNext(clean);
    await expect(waitPromise).resolves.toBe(clean);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes even when subscribe emits a clean snapshot synchronously', async () => {
    const unsubscribe = vi.fn();
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: false });
    const clean = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: false, fromCache: false });

    const confirmed = await waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      isCurrent: () => true,
      subscribe: (onNext) => {
        onNext(clean);
        return unsubscribe;
      },
    });

    expect(confirmed).toBe(clean);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('fails closed on deadline with the latest observed metadata and cleans up', async () => {
    vi.useFakeTimers();
    let emitNext!: (snap: ProfileSnapshotLike) => void;
    const unsubscribe = vi.fn();
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: false });
    const latestCached = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: false, fromCache: true });

    const waitPromise = waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      isCurrent: () => true,
      timeoutMs: 5_000,
      subscribe: (onNext) => {
        emitNext = onNext;
        return unsubscribe;
      },
    });
    const assertion = expect(waitPromise).rejects.toBeInstanceOf(ProfileWriteConfirmationTimeoutError);
    emitNext(latestCached);

    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
    await expect(waitPromise).rejects.toMatchObject({ latestSnapshot: latestCached });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('aborts and cleans up immediately when AbortSignal fires', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const unsubscribe = vi.fn();
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: false });

    const waitPromise = waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      isCurrent: () => true,
      signal: controller.signal,
      timeoutMs: 5_000,
      subscribe: () => unsubscribe,
    });
    const assertion = expect(waitPromise).rejects.toBeInstanceOf(ProfileWriteConfirmationAbortedError);
    controller.abort();
    await assertion;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('propagates listener errors and cleans up', async () => {
    let emitError!: (err: unknown) => void;
    const unsubscribe = vi.fn();
    const failure = new Error('permission-denied');
    const initial = makeSnapshot({ interests: ['Musik'] }, { hasPendingWrites: true, fromCache: false });

    const waitPromise = waitForServerConfirmedProfileSnapshot({
      initialSnapshot: initial,
      isCurrent: () => true,
      subscribe: (_onNext, onError) => {
        emitError = onError;
        return unsubscribe;
      },
    });
    const assertion = expect(waitPromise).rejects.toBe(failure);
    emitError(failure);
    await assertion;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
