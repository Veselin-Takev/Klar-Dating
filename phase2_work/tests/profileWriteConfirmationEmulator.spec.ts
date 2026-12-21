// @vitest-environment node
// Real Firebase client SDK regression; active only for the isolated demo-klar Firestore emulator.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore';
import { profileContainsExpectedFields } from '../src/lib/profileWriteConfirmation';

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
  let db: Firestore | undefined;
  let profileRef: ReturnType<typeof doc> | undefined;

  afterAll(async () => {
    if (environment && profileRef) {
      // The production rules intentionally deny client deletes. Remove only
      // this test-owned document through the rules-testing cleanup context.
      await environment.withSecurityRulesDisabled(async context => {
        await deleteDoc(doc(context.firestore(), profileRef!.path));
      });
    }
    await environment?.cleanup();
    environment = undefined;
    db = undefined;
    profileRef = undefined;
  });

  it('confirms updateDoc only after waitForPendingWrites and a server-only readback without pending writes', async () => {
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

    const suffix = randomUUID();
    const uid = 'profile-confirmation-' + suffix;
    const context = environment.authenticatedContext(uid, {
      firebase: { sign_in_provider: 'password' },
    });
    db = context.firestore();
    profileRef = doc(db, 'users', uid);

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
});
