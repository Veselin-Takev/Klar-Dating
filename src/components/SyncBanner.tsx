import React, { useEffect, useState } from "react";
import { flushOfflineQueue, OFFLINE_REPLAY_CANCEL_EVENT } from "../lib/offlineQueue";
import { auth } from "../lib/firebase";
import { onAuthStateChanged } from "firebase/auth";

export const SyncBanner: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [deadLettered, setDeadLettered] = useState<number>(0);
  const [syncError, setSyncError] = useState<boolean>(false);

  useEffect(() => {
    let disposed = false;
    let active: { uid: string; controller: AbortController } | null = null;
    let pausedUid: string | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelRetry = () => {
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
    };
    const syncForUser = async (user: typeof auth.currentUser) => {
      if (!user || disposed || pausedUid === user.uid) return;
      // Auth listener and initial online event may fire together. Never
      // concurrently replay the same queue, and cancel old-account work.
      if (active?.uid === user.uid) return;
      cancelRetry();
      active?.controller.abort();
      const controller = new AbortController();
      const running = { uid: user.uid, controller };
      active = running;
      const isCurrent = () => !disposed && !controller.signal.aborted && auth.currentUser?.uid === user.uid;
      setIsSyncing(true);
      setSyncError(false);
      try {
        const token = await user.getIdToken();
        if (!isCurrent()) return;
        const result = await flushOfflineQueue({
          ownerUid: user.uid,
          token,
          signal: controller.signal,
          isCurrentUser: isCurrent,
        });
        if (isCurrent()) {
          setDeadLettered(result.deadLettered);
          // No idle polling: resume only while this account still has queued
          // work. A 60s interval is >= the queue's maximum retry backoff.
          if (result.remaining > 0 && navigator.onLine) {
            cancelRetry();
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (isCurrent()) void syncForUser(auth.currentUser);
            }, 60_000);
          }
        }
      } catch {
        // An IDB rejection, expired token or network failure must not become
        // an unhandled promise rejection in an event listener.
        if (isCurrent()) setSyncError(true);
      } finally {
        if (active === running) {
          active = null;
          if (!disposed) setIsSyncing(false);
        }
      }
    };

    const handleOnline = () => {
      cancelRetry();
      setIsOnline(true);
      void syncForUser(auth.currentUser);
    };

    const handleOffline = () => {
      cancelRetry();
      setIsOnline(false);
      active?.controller.abort();
      active = null;
      if (!disposed) setIsSyncing(false);
    };

    const cancelReplay = () => {
      cancelRetry();
      pausedUid = auth.currentUser?.uid ?? null;
      active?.controller.abort();
      active = null;
      if (!disposed) setIsSyncing(false);
    };

    const unsubscribeAuth = onAuthStateChanged(auth, user => {
      if (user?.uid !== pausedUid) pausedUid = null;
      if (active && active.uid !== user?.uid) {
        cancelRetry();
        active.controller.abort();
        active = null;
        if (!disposed) setIsSyncing(false);
      }
      if (!user) {
        cancelRetry();
        setDeadLettered(0);
        setSyncError(false);
      } else if (navigator.onLine) {
        void syncForUser(user);
      }
    });
    // The auth listener initiates the first sync. Avoid a duplicate kick-off.
    window.addEventListener(OFFLINE_REPLAY_CANCEL_EVENT, cancelReplay);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      disposed = true;
      cancelRetry();
      active?.controller.abort();
      unsubscribeAuth();
      window.removeEventListener(OFFLINE_REPLAY_CANCEL_EVENT, cancelReplay);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (isOnline && !isSyncing && deadLettered === 0 && !syncError) return null;

  return (
    <div
      role={!isOnline || syncError || deadLettered > 0 ? "alert" : "status"}
      className={`fixed bottom-4 left-4 right-4 z-50 flex items-center justify-between rounded-xl px-4 py-2.5 text-xs font-semibold shadow-lg sm:left-auto sm:right-4 sm:w-80 ${
        !isOnline ? "bg-amber-600 text-white" : "bg-neutral-800 text-neutral-200 border border-neutral-700"
      }`}
    >
      <span>
        {!isOnline
          ? "Offline: Aktionen werden zwischengespeichert."
          : isSyncing
            ? "Verbindung wiederhergestellt. Synchronisiere..."
            : syncError
              ? "Offline-Synchronisierung fehlgeschlagen. Bitte erneut verbinden."
              : `${deadLettered} Offline-Nachricht${deadLettered === 1 ? "" : "en"} konnte${deadLettered === 1 ? "" : "n"} nicht automatisch gesendet werden. Bitte erneut senden.`}
      </span>
      {isSyncing && <span className="animate-spin text-sm" aria-hidden="true">⟳</span>}
    </div>
  );
};
