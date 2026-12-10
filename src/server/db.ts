import { getApps, initializeApp, type App } from 'firebase-admin/app';

export function getServerFirebaseApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    (process.env.VITE_EMULATOR === 'true' ? 'demo-klar' : undefined);
  return initializeApp(projectId ? { projectId } : undefined);
}