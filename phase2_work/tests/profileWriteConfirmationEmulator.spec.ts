// @vitest-environment node
// Real Firebase client SDK regression; active only for the isolated demo-klar Firestore emulator.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  onSnapshot,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  type DocumentSnapshot,
} from 'firebase/firestore';
import {
  profileContainsExpectedFields,
  waitForServerConfirmedProfileSnapshot,
} from '../src/lib/profileWriteConfirmation';

const firestoreEmulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const emulatorRequested = Boolean(firestoreEmulatorHost);
const projectIds = [
  process.env.GCLOUD_PROJECT,
  process.env.GOOGLE_CLOUD_PROJECT,
  process.env.FIREBASE_PROJECT_ID,
].filter((value): value is string => Boolean(value));
const firebaseConfig = JSON.parse(readFileSync('firebase.json', 'utf8')) as {
  emulators?: { firestore?: { port?: number } };
};
const expectedFirestorePort = firebaseConfig.emulators?.firestore?.port;
const firestoreHostMatch = /^(127\.0\.0\.1|localhost):([0-9]{1,5})$/.exec(firestoreEmulatorHost);

if (emulatorRequested && (
  !firestoreHostMatch
  || Number(firestoreHostMatch[2]) !== expectedFirestorePort
  || projectIds.length === 0
  || projectIds.some(projectId => projectId !== 'demo-klar')
  || process.env.NODE_ENV === 'production'
  || process.env.KLAR_ALLOW_DURABLE_DB_FALLBACK === 'true'
)) {
  throw new Error('profile_write_confirmation_emulator_unsafe_target');
}

const emulatorEnabled = Boolean(
  firestoreHostMatch
  && Number(firestoreHostMatch[2]) === expectedFirestorePort
  && projectIds.length > 0
  && projectIds.every(projectId => projectId === 'demo-klar'),
);

describe.skipIf(!emulatorEnabled)('profile write confirmation (Firestore Emulator)', () => {
  let environment: RulesTestEnvironment | undefined;
  const profilePaths = new Set<string>();

  async function ensureEnvironment(): Promise<RulesTestEnvironment> {
    if (environment) return environment;
    const firestoreHost = firestoreHostMatch![1]!;
    const firestorePort = Number(firestoreHostMatch![2]!);
    environment = await initializeTestEnvironment({
      projectId: 'demo-klar',
      firestore: {
        host: firestoreHost,
        port: firestorePort,
        rules: readFileSync('firestore.rules', 'utf8'),
      },
    });
    return environment;
  }

  async function createProfileContext() {
    const env = await ensureEnvironment();
    const uid = 'profile-confirmation-' + randomUUID();
    const context = env.authenticatedContext(uid, {
      firebase: { sign_in_provider: 'password' },
    });
    const db = context.firestore();
    const profileRef = doc(db, 'users', uid);
    profilePaths.add(profileRef.path);
    await setDoc(profileRef, {
      uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      name: 'Emulator profile',
      bio: '',
      interests: [],
      goal: 'undecided',
      musicPreferences: { genres: [], concertGoer: false, playingInstrument: false },
    });
    return { db, profileRef };
  }

  afterAll(async () => {
    if (environment && profilePaths.size > 0) {
      // The production rules intentionally deny client deletes. Remove only
      // test-owned documents through the rules-testing cleanup context.
      await environment.withSecurityRulesDisabled(async context => {
        for (const pathItem of profilePaths) {
          await deleteDoc(doc(context.firestore(), pathItem));
        }
      });
    }
    await environment?.cleanup();
    environment = undefined;
    profilePaths.clear();
  });

  it('confirms updateDoc only after waitForPendingWrites and a server-only readback without pending writes', async () => {
    const env = await ensureEnvironment();
    const suffix = randomUUID();
    const uid = 'profile-confirmation-' + suffix;
    const context = env.authenticatedContext(uid, {
      firebase: { sign_in_provider: 'password' },
    });
    const db = context.firestore();
    const profileRef = doc(db, 'users', uid);
    profilePaths.add(profileRef.path);

    await setDoc(profileRef, {
      uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      name: 'Emulator profile',
      bio: '',
      interests: [],
      goal: 'undecided',
      musicPreferences: { genres: [], concertGoer: false, playingInstrument: false },
    });

    const expectedFields = {
      interests: ['Musik', 'Reisen'],
      musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
      updatedAt: new Date().toISOString(),
    };
    await updateDoc(profileRef, expectedFields);
    await waitForPendingWrites(db);
    const confirmed = await getDocFromServer(profileRef);
    const confirmedData = confirmed.data();

    expect(confirmed.exists()).toBe(true);
    expect(confirmedData).toBeDefined();
    expect(confirmed.metadata.fromCache).toBe(false);
    expect(confirmed.metadata.hasPendingWrites).toBe(false);
    expect(profileContainsExpectedFields(confirmedData ?? {}, expectedFields)).toBe(true);
  }, 30_000);

  it('resolves a pending initial view to a server-confirmed snapshot via onSnapshot without a second write', async () => {
    const { db, profileRef } = await createProfileContext();
    const expectedFields = {
      interests: ['Musik'],
      musicPreferences: { genres: ['Indie'], concertGoer: true, playingInstrument: false },
      updatedAt: new Date().toISOString(),
    };
    await updateDoc(profileRef, expectedFields);
    await waitForPendingWrites(db);
    const serverSnapshot = await getDocFromServer(profileRef);
    const syntheticPendingInitial = {
      exists: () => serverSnapshot.exists(),
      data: () => serverSnapshot.data(),
      metadata: { fromCache: false, hasPendingWrites: true },
    } as DocumentSnapshot;

    const confirmed = await waitForServerConfirmedProfileSnapshot({
      initialSnapshot: syntheticPendingInitial,
      isCurrent: () => true,
      timeoutMs: 5_000,
      subscribe: (onNext, onError) =>
        onSnapshot(profileRef, { includeMetadataChanges: true }, onNext, onError),
    });

    expect(confirmed.exists()).toBe(true);
    expect(confirmed.metadata.fromCache).toBe(false);
    expect(confirmed.metadata.hasPendingWrites).toBe(false);
    expect(profileContainsExpectedFields(confirmed.data() ?? {}, expectedFields)).toBe(true);
  }, 30_000);

  it('holds confirmation until a second local write started after waitForPendingWrites commits on the server', async () => {
    const { db, profileRef } = await createProfileContext();
    await updateDoc(profileRef, {
      interests: ['Lesen'],
      updatedAt: new Date().toISOString(),
    });
    await waitForPendingWrites(db);

    const secondFields = {
      interests: ['Musik', 'Reisen'],
      musicPreferences: { genres: ['Jazz'], concertGoer: true, playingInstrument: false },
      updatedAt: new Date().toISOString(),
    };

    let networkDisabled = false;
    try {
      await disableNetwork(db);
      networkDisabled = true;

      const secondWrite = updateDoc(profileRef, secondFields);
      const pendingSnapshot = await new Promise<DocumentSnapshot>((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          unsub();
          reject(new Error('Expected a real local snapshot with hasPendingWrites=true'));
        }, 5_000);
        const unsub = onSnapshot(
          profileRef,
          { includeMetadataChanges: true },
          snap => {
            if (!done && snap.metadata.hasPendingWrites) {
              done = true;
              clearTimeout(timer);
              unsub();
              resolve(snap);
            }
          },
          err => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              unsub();
              reject(err);
            }
          },
        );
      });

      let resolvedWhileOffline = false;
      const confirmPromise = waitForServerConfirmedProfileSnapshot({
        initialSnapshot: pendingSnapshot,
        isCurrent: () => true,
        timeoutMs: 10_000,
        subscribe: (onNext, onError) =>
          onSnapshot(profileRef, { includeMetadataChanges: true }, onNext, onError),
      }).then(snap => {
        resolvedWhileOffline = true;
        return snap;
      });

      await new Promise(resolve => setTimeout(resolve, 150));
      expect(resolvedWhileOffline).toBe(false);

      await enableNetwork(db);
      networkDisabled = false;

      const confirmed = await confirmPromise;
      await secondWrite;
      expect(confirmed.exists()).toBe(true);
      expect(confirmed.metadata.fromCache).toBe(false);
      expect(confirmed.metadata.hasPendingWrites).toBe(false);
      expect(profileContainsExpectedFields(confirmed.data() ?? {}, secondFields)).toBe(true);
      expect(profileContainsExpectedFields(confirmed.data() ?? {}, {
        ...secondFields,
        interests: ['Falsch'],
      })).toBe(false);
    } finally {
      if (networkDisabled) {
        await enableNetwork(db);
      }
    }
  }, 30_000);
});
