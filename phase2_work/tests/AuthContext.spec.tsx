import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { browserLocalPersistence, browserSessionPersistence, createUserWithEmailAndPassword, setPersistence, signInAnonymously, signInWithEmailAndPassword } from 'firebase/auth';
import { AuthProvider, useAuth } from '../src/lib/AuthContext';
import { hasDiagnosticsConsent, setDiagnosticsConsent } from '../src/lib/telemetryPrivacy';
import type { ProfileSnapshotLike } from '../src/lib/profileWriteConfirmation';

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as User | null },
  listener: undefined as unknown as (user: User | null) => Promise<void>,
  snapshot: undefined as unknown as (data: ProfileSnapshotLike) => void,
  snapshotSubscriptions: [] as Array<{
    options: unknown;
    onNext: (data: ProfileSnapshotLike) => void;
    onError?: (error: unknown) => void;
    unsubscribe: ReturnType<typeof vi.fn>;
  }>,
  read: vi.fn(),
  firestoreCalls: [] as string[],
  lastUpdatePayload: null as Record<string, unknown> | null,
  lastReadMetadata: null as { fromCache: boolean; hasPendingWrites: boolean } | null,
  updateDoc: vi.fn(),
  waitForPendingWrites: vi.fn(),
}));
vi.mock('../src/lib/firebase', () => ({ auth: mocks.auth, db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, _collection: string, uid: string) => ({ uid }),
  getDocFromServer: async (...args: unknown[]) => {
    mocks.firestoreCalls.push('getDocFromServer');
    const result = await mocks.read(...args);
    mocks.lastReadMetadata = result?.metadata ?? null;
    return result;
  },
  setDoc: vi.fn(), updateDoc: mocks.updateDoc,
  waitForPendingWrites: mocks.waitForPendingWrites,
  onSnapshot: (_ref: unknown, options: unknown, onNext: typeof mocks.snapshot, onError?: (error: unknown) => void) => {
    const unsubscribe = vi.fn();
    mocks.snapshotSubscriptions.push({ options, onNext, onError, unsubscribe });
    if (mocks.snapshotSubscriptions.length === 1) mocks.snapshot = onNext;
    mocks.firestoreCalls.push('onSnapshot');
    return unsubscribe;
  },
}));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: typeof mocks.listener) => { mocks.listener = callback; return vi.fn(); },
  getRedirectResult: vi.fn().mockResolvedValue(null),
  signInWithPopup: vi.fn(), signInWithRedirect: vi.fn(), signInAnonymously: vi.fn(),
  GoogleAuthProvider: vi.fn(), signOut: vi.fn(), signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(), setPersistence: vi.fn(),
  browserLocalPersistence: {}, browserSessionPersistence: {},
}));
let context: { current: ReturnType<typeof useAuth> };
const grant = { version: 1, zwecke: { fehlerberichte: true }, widerrufenAm: null };
const snapshot = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data, metadata: { hasPendingWrites: false, fromCache: false } });
const account = (uid: string) => ({ uid, isAnonymous: false, getIdToken: async () => 'test-token' }) as User;
async function signIn(uid: string) {
  await act(async () => { mocks.auth.currentUser = account(uid); await mocks.listener(mocks.auth.currentUser); });
}
beforeEach(() => {
  localStorage.clear();
  mocks.read.mockReset();
  mocks.firestoreCalls.length = 0;
  mocks.snapshotSubscriptions.length = 0;
  mocks.snapshot = undefined as unknown as (data: ProfileSnapshotLike) => void;
  mocks.lastUpdatePayload = null;
  mocks.lastReadMetadata = null;
  mocks.updateDoc.mockReset();
  mocks.updateDoc.mockImplementation(async (_ref: unknown, payload: Record<string, unknown>) => {
    mocks.firestoreCalls.push('updateDoc');
    mocks.lastUpdatePayload = payload;
  });
  mocks.waitForPendingWrites.mockReset();
  mocks.waitForPendingWrites.mockImplementation(async () => {
    mocks.firestoreCalls.push('waitForPendingWrites');
  });
  mocks.auth.currentUser = null;
  setDiagnosticsConsent(false);
  context = renderHook(() => useAuth(), { wrapper: AuthProvider }).result;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); setDiagnosticsConsent(false); });

describe('authoritative profile state', () => {
  it('ignores every legacy browser age, consent and profile override', async () => {
    for (const key of ['klar_is_adult', 'klar_is_adult_alice']) localStorage.setItem(key, 'true');
    for (const key of ['klar_einwilligung', 'klar_einwilligung_alice']) localStorage.setItem(key, JSON.stringify(grant));
    localStorage.setItem('klar_user_state_alice', JSON.stringify({ isAdult: true, einwilligung: grant }));
    localStorage.setItem('klar_einw_fehlerberichte', 'ja');
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: false, einwilligung: null }));
    await signIn('alice');
    expect(context.current.profileData).toMatchObject({ uid: 'alice', isAdult: false, einwilligung: null });
    expect(hasDiagnosticsConsent()).toBe(false);
    expect(context.current.loading).toBe(false);
  });

  it('applies server revocations rather than keeping a previous grant', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    expect(hasDiagnosticsConsent()).toBe(true);
    act(() => mocks.snapshot(snapshot({ uid: 'alice', isAdult: false, einwilligung: null })));
    expect(context.current.profileData?.isAdult).toBe(false);
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('clears authorization when the authoritative refresh fails', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    mocks.read.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => { await expect(context.current.refreshProfile()).rejects.toThrow('unavailable'); });
    expect(context.current.profileData).toBeNull();
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('does not apply a late read from a previous account', async () => {
    let finish!: (value: ReturnType<typeof snapshot>) => void;
    mocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let oldRequest!: Promise<void>;
    await act(async () => { mocks.auth.currentUser = account('alice'); oldRequest = mocks.listener(mocks.auth.currentUser); });
    mocks.read.mockResolvedValue(snapshot({ uid: 'bob', isAdult: false }));
    await signIn('bob');
    await act(async () => { finish(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant })); await oldRequest; });
    expect(context.current.profileData?.uid).toBe('bob');
    expect(context.current.profileData?.isAdult).toBe(false);
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('works with blocked browser storage and never authorizes a cached snapshot', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: false }));
    await signIn('alice');
    act(() => mocks.snapshot({ ...snapshot({ isAdult: true, einwilligung: grant }), metadata: { fromCache: true, hasPendingWrites: false } }));
    expect(context.current.profileData?.isAdult).toBe(false);
    expect(hasDiagnosticsConsent()).toBe(false);
  });
  it('revokes consent and adult state when an authoritative server snapshot omits those fields', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    expect(hasDiagnosticsConsent()).toBe(true);
    act(() => mocks.snapshot(snapshot({ uid: 'alice', name: 'Alice' })));
    expect(context.current.profileData?.isAdult).not.toBe(true);
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it.each(['signInWithEmail', 'signUpWithEmail'] as const)(
    'sets durable Firebase persistence before %s rather than inheriting guest session scope',
    async (operation) => {
      const persist = vi.mocked(setPersistence);
      const login = vi.mocked(signInWithEmailAndPassword);
      const signup = vi.mocked(createUserWithEmailAndPassword);
      persist.mockReset();
      login.mockReset();
      signup.mockReset();
      let finishPersistence!: () => void;
      persist.mockImplementationOnce(() => new Promise<void>(resolve => { finishPersistence = resolve; }));
      login.mockResolvedValue({} as Awaited<ReturnType<typeof signInWithEmailAndPassword>>);
      signup.mockResolvedValue({} as Awaited<ReturnType<typeof createUserWithEmailAndPassword>>);
      const authentication = context.current[operation]('test@example.invalid', 'test-password');
      expect(login).not.toHaveBeenCalled();
      expect(signup).not.toHaveBeenCalled();
      await act(async () => { finishPersistence(); await authentication; });
      expect(persist).toHaveBeenCalledWith(mocks.auth, browserLocalPersistence);
      const authCall = operation === 'signInWithEmail' ? login : signup;
      expect(authCall).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects profile save confirmation when the server view still has pending writes', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true }));
    await signIn('alice');
    vi.useFakeTimers();
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));
    let assertion!: Promise<void>;
    await act(async () => {
      const save = context.current.updateProfileData({ interests: ['Musik'] });
      assertion = expect(save).rejects.toThrow('serverseitig bestätigt');
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      await assertion;
    });
    expect(mocks.snapshotSubscriptions).toHaveLength(2);
    expect(mocks.snapshotSubscriptions[1]?.options).toEqual({ includeMetadataChanges: true });
    expect(mocks.snapshotSubscriptions[1]?.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('emits a distinct fail-closed code and PII-free diagnostics when expected fields do not match', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true }));
    await signIn('alice');
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({
        uid: 'alice',
        ...(mocks.lastUpdatePayload ?? {}),
        interests: ['Reisen'],
      }),
      metadata: { fromCache: false, hasPendingWrites: false },
    }));

    await act(async () => {
      await expect(context.current.updateProfileData({ interests: ['Musik'] }))
        .rejects.toMatchObject({
          code: 'ERR_PROFILE_FIELD_MISMATCH',
          message: 'Die Profiländerung konnte nicht serverseitig bestätigt werden.',
        });
    });

    expect(context.current.profileData).toBeNull();
    expect(hasDiagnosticsConsent()).toBe(false);
    const safeMetadata = log.mock.calls.find(args => args[0] === 'Profil konnte nicht gespeichert werden')?.[1];
    expect(safeMetadata).toEqual({
      code: 'ERR_PROFILE_FIELD_MISMATCH',
      hasPendingWrites: false,
      fromCache: false,
      expectedFieldGroups: { interests: false, updatedAt: true },
      accountStatusPhase: 'account_status_check_skipped',
    });
    const serialized = JSON.stringify(safeMetadata);
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('Musik');
    expect(serialized).not.toContain('Reisen');
  });

  it('uses the ordered pending-write failure code and reports only boolean field-group results', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true }));
    await signIn('alice');
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));

    vi.useFakeTimers();
    let assertion!: Promise<void>;
    await act(async () => {
      const save = context.current.updateProfileData({
        interests: ['Musik'],
        musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
      });
      assertion = expect(save).rejects.toMatchObject({
        code: 'ERR_PROFILE_PENDING_WRITES',
        message: 'Die Profiländerung konnte nicht serverseitig bestätigt werden.',
      });
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      await assertion;
    });
    expect(mocks.snapshotSubscriptions).toHaveLength(2);
    expect(mocks.snapshotSubscriptions[1]?.unsubscribe).toHaveBeenCalledTimes(1);

    expect(context.current.profileData).toBeNull();
    expect(hasDiagnosticsConsent()).toBe(false);
    const safeMetadata = log.mock.calls.find(args => args[0] === 'Profil konnte nicht gespeichert werden')?.[1];
    expect(safeMetadata).toEqual({
      code: 'ERR_PROFILE_PENDING_WRITES',
      hasPendingWrites: true,
      fromCache: false,
      expectedFieldGroups: { interests: true, musicPreferences: true, updatedAt: true },
      accountStatusPhase: 'account_status_check_skipped',
    });
    const serialized = JSON.stringify(safeMetadata);
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('Musik');
    expect(serialized).not.toContain('Jazz');
  });

  it('confirms a profile write only after updateDoc, waitForPendingWrites and a server readback', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true }));
    await signIn('alice');
    mocks.firestoreCalls.length = 0;
    mocks.read.mockImplementationOnce(() => snapshot({
      uid: 'alice',
      ...(mocks.lastUpdatePayload ?? {}),
    }));

    await act(async () => {
      await context.current.updateProfileData({
        interests: ['Musik', 'Reisen'],
        musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
      });
    });

    expect(mocks.firestoreCalls).toEqual([
      'updateDoc',
      'waitForPendingWrites',
      'getDocFromServer',
    ]);
    expect(mocks.lastReadMetadata).toEqual({ fromCache: false, hasPendingWrites: false });
    expect(mocks.lastUpdatePayload).toMatchObject({
      interests: ['Musik', 'Reisen'],
      musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
    });
    expect(mocks.lastUpdatePayload?.updatedAt).toEqual(expect.any(String));
    expect(context.current.profileData?.interests).toEqual(['Musik', 'Reisen']);
    expect(context.current.profileData?.musicPreferences).toEqual({
      genres: ['Jazz'], concertGoer: true, playingInstrument: false,
    });
  });

  it('confirms a single write when getDocFromServer is still pending and a later metadata snapshot becomes clean', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    mocks.firestoreCalls.length = 0;
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', isAdult: true, einwilligung: grant, ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));

    let save!: Promise<void>;
    await act(async () => {
      save = context.current.updateProfileData({
        interests: ['Musik'],
        musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
      });
      for (let i = 0; i < 10 && mocks.snapshotSubscriptions.length < 2; i++) await Promise.resolve();
    });

    expect(mocks.snapshotSubscriptions).toHaveLength(2);
    expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
    const waiter = mocks.snapshotSubscriptions[1]!;
    expect(waiter.options).toEqual({ includeMetadataChanges: true });

    await act(async () => {
      waiter.onNext(snapshot({
        uid: 'alice',
        isAdult: true,
        einwilligung: grant,
        ...(mocks.lastUpdatePayload ?? {}),
      }));
      await save;
    });

    expect(waiter.unsubscribe).toHaveBeenCalledTimes(1);
    expect(context.current.profileData?.interests).toEqual(['Musik']);
    expect(context.current.profileData?.isAdult).toBe(true);
    expect(hasDiagnosticsConsent()).toBe(true);
  });

  it('fails closed with ERR_PROFILE_FIELD_MISMATCH after a pending snapshot resolves with wrong fields', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));

    let save!: Promise<void>;
    let assertion!: Promise<void>;
    await act(async () => {
      save = context.current.updateProfileData({ interests: ['Musik'] });
      assertion = expect(save).rejects.toMatchObject({ code: 'ERR_PROFILE_FIELD_MISMATCH' });
      for (let i = 0; i < 10 && mocks.snapshotSubscriptions.length < 2; i++) await Promise.resolve();
    });
    const waiter = mocks.snapshotSubscriptions[1]!;
    await act(async () => {
      waiter.onNext(snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}), interests: ['Reisen'] }));
      await assertion;
    });

    expect(waiter.unsubscribe).toHaveBeenCalledTimes(1);
    expect(context.current.profileData).toBeNull();
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('propagates listener errors from the confirmation waiter and cleans up', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));

    let assertion!: Promise<void>;
    await act(async () => {
      const save = context.current.updateProfileData({ interests: ['Musik'] });
      assertion = expect(save).rejects.toThrow('listener-boom');
      for (let i = 0; i < 10 && mocks.snapshotSubscriptions.length < 2; i++) await Promise.resolve();
    });
    const waiter = mocks.snapshotSubscriptions[1]!;
    await act(async () => {
      waiter.onError?.(new Error('listener-boom'));
      await assertion;
    });

    expect(waiter.unsubscribe).toHaveBeenCalledTimes(1);
    expect(context.current.profileData).toBeNull();
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('aborts an active confirmation waiter on account switch without touching the new account', async () => {
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true, einwilligung: grant }));
    await signIn('alice');
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));

    let assertion!: Promise<void>;
    await act(async () => {
      const save = context.current.updateProfileData({ interests: ['Musik'] });
      assertion = expect(save).rejects.toThrow('Die Sitzung hat sich geändert.');
      for (let i = 0; i < 10 && mocks.snapshotSubscriptions.length < 2; i++) await Promise.resolve();
    });
    const aliceWaiter = mocks.snapshotSubscriptions[1]!;
    mocks.read.mockResolvedValue(snapshot({ uid: 'bob', isAdult: false }));
    await signIn('bob');
    await act(async () => {
      await assertion;
    });

    expect(aliceWaiter.unsubscribe).toHaveBeenCalledTimes(1);
    expect(context.current.profileData?.uid).toBe('bob');
    expect(context.current.profileData?.isAdult).toBe(false);
    expect(hasDiagnosticsConsent()).toBe(false);
  });

  it('aborts and unsubscribes an active confirmation waiter on unmount', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    mocks.read.mockResolvedValue(snapshot({ uid: 'alice', isAdult: true }));
    await act(async () => {
      mocks.auth.currentUser = account('alice');
      await mocks.listener(mocks.auth.currentUser);
    });
    mocks.read.mockImplementationOnce(() => ({
      ...snapshot({ uid: 'alice', ...(mocks.lastUpdatePayload ?? {}) }),
      metadata: { fromCache: false, hasPendingWrites: true },
    }));
    const countBefore = mocks.snapshotSubscriptions.length;
    let assertion!: Promise<void>;
    await act(async () => {
      const save = result.current.updateProfileData({ interests: ['Musik'] });
      assertion = expect(save).rejects.toThrow('Die Sitzung hat sich geändert.');
      for (let i = 0; i < 10 && mocks.snapshotSubscriptions.length <= countBefore; i++) await Promise.resolve();
    });
    const waiter = mocks.snapshotSubscriptions[mocks.snapshotSubscriptions.length - 1]!;
    unmount();
    await act(async () => {
      await assertion;
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(waiter.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it.each(['signInWithEmail', 'signUpWithEmail'] as const)(
    'does not authenticate through %s when persistence fails', async operation => {
      vi.mocked(setPersistence).mockRejectedValueOnce(new Error('Persistence unavailable'));
      const authCall = operation === 'signInWithEmail' ? vi.mocked(signInWithEmailAndPassword) : vi.mocked(createUserWithEmailAndPassword);
      authCall.mockClear();
      await expect(context.current[operation]('test@example.invalid', 'test-password')).rejects.toThrow('Persistence unavailable');
      expect(authCall).not.toHaveBeenCalled();
    },
  );

  it('keeps guest authentication scoped to the browser session', async () => {
    vi.mocked(setPersistence).mockResolvedValueOnce(undefined);
    vi.mocked(signInAnonymously).mockClear();
    await context.current.signInAsGuest();
    expect(setPersistence).toHaveBeenLastCalledWith(mocks.auth, browserSessionPersistence);
    expect(signInAnonymously).toHaveBeenCalledTimes(1);
  });
});
