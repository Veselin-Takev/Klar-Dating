import { klarStorage } from '../lib/userScopedStorage';
import { useEffect, useState } from 'react';
import { onSnapshotsInSync } from 'firebase/firestore';
import { db } from './firebase';

export function useFirestoreSyncTime(): Date | null {
  const [lastSync, setLastSync] = useState<Date | null>(() => {
    const saved = klarStorage.getItem('klar_last_firestore_sync');
    if (!saved) return null;
    const ts = Number.parseInt(saved, 10);
    return Number.isFinite(ts) && ts > 0 ? new Date(ts) : null;
  });

  useEffect(() => {
    const unsubscribe = onSnapshotsInSync(db, () => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const now = new Date();
        setLastSync(now);
        klarStorage.setItem('klar_last_firestore_sync', now.getTime().toString());
      }
    });
    return () => unsubscribe();
  }, []);

  return lastSync;
}
