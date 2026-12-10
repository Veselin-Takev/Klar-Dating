import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, initializeFirestore, connectFirestoreEmulator, doc, getDocFromServer } from 'firebase/firestore';

const emulator = import.meta.env.VITE_EMULATOR === 'true';
const isTestEnv = import.meta.env.MODE === 'test' || Boolean(import.meta.env.VITEST);
const useLocalFallback = emulator || isTestEnv;

const envFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || (useLocalFallback ? 'demo-klar-api-key' : ''),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || (useLocalFallback ? 'demo-klar.firebaseapp.com' : ''),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || (useLocalFallback ? 'demo-klar' : ''),
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

const firestoreDatabaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID || undefined;

const config = useLocalFallback
  ? { ...envFirebaseConfig, projectId: 'demo-klar' }
  : envFirebaseConfig;

const app = initializeApp(config);

const imCodespace =
  typeof window !== 'undefined' && /\.app\.github\.dev$/.test(window.location.hostname);

const emulatorHost = (port: number): string =>
  imCodespace ? window.location.hostname.replace(/-\d+\./, `-${port}.`) : '127.0.0.1';

export const auth = getAuth(app);

export const db = !emulator
  ? (firestoreDatabaseId
      ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, firestoreDatabaseId)
      : initializeFirestore(app, { experimentalAutoDetectLongPolling: true }))
  : imCodespace
    ? initializeFirestore(app, {
        host: emulatorHost(8080),
        ssl: true,
        experimentalForceLongPolling: true,
      })
    : getFirestore(app);

if (emulator) {
  connectAuthEmulator(
    auth,
    imCodespace ? `https://${emulatorHost(9099)}` : 'http://127.0.0.1:9099',
    { disableWarnings: true },
  );
  if (!imCodespace) {
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  console.info(
    '%cKlar läuft gegen die lokalen Emulatoren (Projekt demo-klar). Keine echten Daten.',
    'background:#3f4a3c;color:#fff;padding:2px 6px;border-radius:4px',
  );
  console.info(
    imCodespace
      ? `Emulatoren über die Codespaces-Weiterleitung: Auth ${emulatorHost(9099)}, ` +
        `Firestore ${emulatorHost(8080)}. Beide Ports müssen auf „Public" stehen.`
      : 'Emulatoren über 127.0.0.1 — Ports 9099 und 8080.',
  );
}

let connectionTested = false;
async function testConnection() {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
if (typeof window !== 'undefined' && typeof auth?.onAuthStateChanged === 'function') {
  const unsubscribeConnectionCheck = auth.onAuthStateChanged((user) => {
    if (user) {
      unsubscribeConnectionCheck();
      void testConnection();
    }
  });
}

export { app };