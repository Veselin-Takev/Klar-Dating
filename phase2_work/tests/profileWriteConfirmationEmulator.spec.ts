// @vitest-environment node
// Real Firebase client SDK regression; active only for the isolated demo-klar emulators.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore';
import { profileContainsExpectedFields } from '../src/lib/profileWriteConfirmation';

const firestoreEmulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '';
const authEmulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '';
const emulatorRequested = Boolean(firestoreEmulatorHost || authEmulatorHost);
const projectIds = [
  process.env.GCLOUD_PROJECT,
  process.env.GOOGLE_CLOUD_PROJECT,
  process.env.FIREBASE_PROJECT_ID,
].filter((value): value is string => Boolean(value));
const firebaseConfig = JSON.parse(readFileSync('firebase.json', 'utf8')) as {
  emulators?: { auth?: { port?: number }; firestore?: { port?: number } };
};
const expectedAuthPort = firebaseConfig.emulators?.auth?.port;
const expectedFirestorePort = firebaseConfig.emulators?.firestore?.port;
const authHostMatch = /^(127\.0\.0\.1|localhost):([0-9]{1,5})$/.exec(authEmulatorHost);
const firestoreHostMatch = /^(127\.0\.0\.1|localhost):([0-9]{1,5})$/.exec(firestoreEmulatorHost);

if (emulatorRequested && (
  !authHostMatch
  || Number(authHostMatch[2]) !== expectedAuthPort
  || !firestoreHostMatch
  || Number(firestoreHostMatch[2]) !== expectedFirestorePort
  || projectIds.length === 0
  || projectIds.some(projectId => projectId !== 'demo-klar')
  || process.env.NODE_ENV === 'production'
  || process.env.KLAR_ALLOW_DURABLE_DB_FALLBACK === 'true'
)) {
  throw new Error('profile_write_confirmation_emulator_unsafe_target');
}

const emulatorEnabled = Boolean(
  authHostMatch
  && Number(authHostMatch[2]) === expectedAuthPort
  && firestoreHostMatch
  && Number(firestoreHostMatch[2]) === expectedFirestorePort
  && projectIds.length > 0
  && projectIds.every(projectId => projectId === 'demo-klar'),
);

describe.skipIf(!emulatorEnabled)('profile write confirmation (Firestore Emulator)', () => {
  let app: FirebaseApp | undefined;
  let auth: Auth | undefined;
  let db: Firestore | undefined;
  let profileRef: ReturnType<typeof doc> | undefined;

  afterEach(async () => {
    if (profileRef && db) await deleteDoc(profileRef).catch(() => undefined);
    if (auth?.currentUser) await deleteUser(auth.currentUser).catch(() => undefined);
    if (app) await deleteApp(app);
    app = undefined;
    auth = undefined;
    db = undefined;
    profileRef = undefined;
  });

  it('confirms updateDoc only after waitForPendingWrites and a server-only readback without pending writes', async () => {
    const suffix = randomUUID();
    app = initializeApp({
      apiKey: 'demo-klar-emulator-only',
      authDomain: 'demo-klar.firebaseapp.com',
      projectId: 'demo-klar',
    }, 'profile-write-confirmation-' + suffix);
    auth = getAuth(app);
    connectAuthEmulator(auth, `http://${authEmulatorHost}`, { disableWarnings: true });
    db = getFirestore(app);
    const firestoreHost = firestoreHostMatch![1]!;
    const firestorePort = Number(firestoreHostMatch![2]!);
    connectFirestoreEmulator(db, firestoreHost, firestorePort);

    const email = `profile-confirmation-${suffix}@example.invalid`;
    const credentials = await createUserWithEmailAndPassword(auth, email, 'emulator-only-password-123');
    profileRef = doc(db, 'users', credentials.user.uid);
    await setDoc(profileRef, {
      uid: credentials.user.uid,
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
