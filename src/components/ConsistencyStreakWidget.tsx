import { klarStorage } from '../lib/userScopedStorage';
import { readRitualStreakState } from '../lib/ritualStreak';
import { useAuth } from '../lib/AuthContext';
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Coffee } from 'lucide-react';

export const ConsistencyStreakWidget: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const [actionError, setActionError] = useState<{ uid: string | null; message: string } | null>(null);

  useEffect(() => {
    if (authLoading || !activeUid) return;

    const handleStorageChange = () => {
      setStorageTick(prev => prev + 1);
    };

    window.addEventListener('klar_ritual_completed', handleStorageChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('klar_ritual_completed', handleStorageChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [activeUid, authLoading]);

  const { streak, isOnVacation, vacationDaysLeft, readError } = useMemo(() => {
    if (authLoading || !activeUid) {
      return { streak: 0, isOnVacation: false, vacationDaysLeft: 0, readError: null as string | null };
    }
    const tickSnapshot = storageTick;
    void tickSnapshot;
    const saved = klarStorage.getItem('klar_rituals_streak');
    try {
      const next = readRitualStreakState(saved);
      return { ...next, readError: null as string | null };
    } catch (e) {
      console.warn(e);
      return {
        streak: 0,
        isOnVacation: false,
        vacationDaysLeft: 0,
        readError: "Fehler beim Laden/Verarbeiten der Daten.",
      };
    }
  }, [activeUid, authLoading, storageTick]);

  const uiError = (actionError && actionError.uid === activeUid ? actionError.message : null) ?? readError;

  const resumeVacation = () => {
    try {
      const saved = klarStorage.getItem('klar_rituals_streak');
      if (!saved) throw new Error('Streak not found');
      const data: unknown = JSON.parse(saved);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid streak');
      const record = data as Record<string, unknown>;
      delete record.vacationUntil;
      // One-day grace preserves earned days without pretending that a ritual happened.
      const grace = new Date();
      grace.setHours(0, 0, 0, 0);
      grace.setDate(grace.getDate() + 1);
      record.resumeGraceUntil = grace.toISOString();
      // Preserve earned days while resuming; never fabricate a new completion.
      klarStorage.setItem('klar_rituals_streak', JSON.stringify(record));
      setActionError(null);
      window.dispatchEvent(new Event('klar_ritual_completed'));
    } catch {
      setActionError({
        uid: activeUid,
        message: 'Die Ritual-Pause konnte nicht beendet werden. Bitte versuche es erneut.',
      });
    }
  };

  const activateVacation = () => {
    try {
      const saved = klarStorage.getItem('klar_rituals_streak');
      if (saved) {
        const data: unknown = JSON.parse(saved);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid streak');
        const record = data as Record<string, unknown>;
        const today = new Date();
        const vacUntil = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
        record.vacationUntil = vacUntil.toISOString();
        klarStorage.setItem('klar_rituals_streak', JSON.stringify(record));
        setActionError(null);
        window.dispatchEvent(new Event('klar_ritual_completed'));
      }
    } catch (e) {
      console.warn(e);
      setActionError({ uid: activeUid, message: "Fehler beim Laden/Verarbeiten der Daten." });
    }
  };

  if (streak === 0) return null;

  return (
    <div className="bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6">
      {uiError && <div role="alert" className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="flex items-center gap-4">
        <div className="w-10 h-10 rounded-full bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light flex items-center justify-center shrink-0" aria-hidden="true">
          <CalendarDays size={18} />
        </div>
        <div className="flex-1">
          <h4 className="font-medium text-stone-900 dark:text-stone-100 flex flex-wrap items-center gap-2">
            Ritual-Kontinuität
            <span className="bg-stone-200 dark:bg-stone-700 text-stone-700 dark:text-stone-200 text-xs px-2 py-0.5 rounded-full font-semibold whitespace-nowrap shrink-0">
              {streak} {streak === 1 ? 'Tag' : 'Tage'}
            </span>
            {isOnVacation && (
              <span className="bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-xs px-2 py-0.5 rounded-full font-semibold whitespace-nowrap shrink-0">
                <Coffee size={12} className="inline mr-1" aria-hidden="true" /> Pausiert ({vacationDaysLeft}T)
              </span>
            )}
          </h4>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
            {isOnVacation
               ? 'Dein Streak ist pausiert und sicher. Erhol dich gut!'
               : 'Gute Gewohnheiten schaffen Klarheit. Bleib dran!'}
          </p>
        </div>
        {isOnVacation ? (
          <button type="button" onClick={resumeVacation} aria-label="Ritual-Pause beenden"
            className="min-h-11 rounded-xl border border-stone-300 dark:border-stone-600 px-4 py-2 text-sm font-medium text-stone-800 dark:text-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            Fortsetzen
          </button>
        ) : (
          <button
            onClick={activateVacation}
            type="button"
            aria-label="Ritual-Kontinuität 7 Tage pausieren"
            title="7 Tage pausieren"
            className="min-h-11 min-w-11 p-2 text-stone-600 dark:text-stone-300 hover:text-brand dark:hover:text-brand-light hover:bg-brand/5 dark:hover:bg-brand-light/5 rounded-full transition-colors shrink-0"
          >
            <Coffee size={18} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
};
