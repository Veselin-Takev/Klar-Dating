import { klarStorage } from '../lib/userScopedStorage';
import { getCalendarDayDiff } from '../lib/isoWeek';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { CheckCircle2, Flame, Award, CalendarCheck, Share2 } from 'lucide-react';
import { toPng } from 'html-to-image';
import { useAuth } from '../lib/AuthContext';

interface ConsistencyState {
  streak: number;
  hasCheckedInToday: boolean;
  showReward: boolean;
}

function loadConsistencyState(): ConsistencyState {
  const savedData = klarStorage.getItem('klar_consistency_streak');
  if (!savedData) {
    return { streak: 0, hasCheckedInToday: false, showReward: false };
  }

  try {
    const parsed: unknown = JSON.parse(savedData);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { streak: 0, hasCheckedInToday: false, showReward: false };
    }
    const rec = parsed as Record<string, unknown>;
    const lastCheckIn = typeof rec.lastCheckIn === 'string' ? rec.lastCheckIn : '';
    const rawStreak = typeof rec.currentStreak === 'number' ? rec.currentStreak : Number(rec.currentStreak);
    const currentStreak = Number.isFinite(rawStreak) && rawStreak >= 0 ? Math.floor(rawStreak) : 0;

    const todayDate = new Date();
    const lastDate = lastCheckIn ? new Date(lastCheckIn) : new Date(NaN);
    const diffDays = Number.isFinite(lastDate.getTime()) ? getCalendarDayDiff(lastDate, todayDate) : Number.POSITIVE_INFINITY;

    if (diffDays === 0) {
      return {
        streak: currentStreak,
        hasCheckedInToday: true,
        showReward: currentStreak >= 7,
      };
    }
    if (diffDays === 1) {
      return {
        streak: currentStreak,
        hasCheckedInToday: false,
        showReward: false,
      };
    }
    return { streak: 0, hasCheckedInToday: false, showReward: false };
  } catch (e) {
    console.error("Error parsing streak data", e);
    return { streak: 0, hasCheckedInToday: false, showReward: false };
  }
}

export const WeeklyConsistencyTracker: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const badgeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onRefresh = () => setStorageTick((t) => t + 1);
    window.addEventListener('storage', onRefresh);
    window.addEventListener('focus', onRefresh);
    return () => {
      window.removeEventListener('storage', onRefresh);
      window.removeEventListener('focus', onRefresh);
    };
  }, []);

  const { streak, hasCheckedInToday, showReward } = useMemo<ConsistencyState>(() => {
    void storageTick;
    if (authLoading || !activeUid) {
      return { streak: 0, hasCheckedInToday: false, showReward: false };
    }
    return loadConsistencyState();
  }, [activeUid, authLoading, storageTick]);

  const handleShare = async () => {
    if (!badgeRef.current) return;
    try {
      const dataUrl = await toPng(badgeRef.current, {
        cacheBust: true,
        backgroundColor: document.documentElement.classList.contains('dark') ? '#1c1917' : '#ffffff'
      });
      const link = document.createElement('a');
      link.download = 'klar-consistency-badge.png';
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error('Failed to generate image', err);
    }
  };

  const handleCheckIn = () => {
    if (authLoading || !activeUid) return;
    const current = loadConsistencyState();
    if (current.hasCheckedInToday) {
      setStorageTick((t) => t + 1);
      return;
    }
    const today = new Date().toDateString();
    const newStreak = current.streak + 1;

    klarStorage.setItem('klar_consistency_streak', JSON.stringify({
      lastCheckIn: today,
      currentStreak: newStreak
    }));
    setStorageTick((t) => t + 1);
  };

  return (
    <div className="bg-white dark:bg-stone-800 rounded-3xl p-6 shadow-sm border border-stone-100 dark:border-stone-700">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
          <CalendarCheck className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
          Wöchentliche Kontinuität
        </h3>
        <div className="flex items-center gap-1.5 px-3 py-1 bg-orange-50 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 rounded-full text-sm font-medium">
          <Flame size={16} aria-hidden="true" className={streak > 0 ? "fill-orange-500" : ""} />
          {streak} {streak === 1 ? 'Tag' : 'Tage'}
        </div>
      </div>

      <p className="text-sm text-stone-600 dark:text-stone-400 mb-6">
        Checke täglich ein, um deine Dating-Kontinuität aufzubauen. Nach 7 Tagen wartet eine besondere Auszeichnung!
      </p>

      <div className="flex justify-between items-center mb-6">
        {[1, 2, 3, 4, 5, 6, 7].map((day) => (
          <div
            key={day}
            className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium
              ${day <= streak
                ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900'
                : 'bg-stone-100 dark:bg-stone-700 text-stone-400 dark:text-stone-400'
              }`}
          >
            {day <= streak ? <CheckCircle2 size={16} aria-hidden="true" /> : day}
          </div>
        ))}
      </div>

      {showReward ? (
        <div className="flex flex-col gap-3">
          <div
            ref={badgeRef}
            className="bg-yellow-50 dark:bg-yellow-900/20 rounded-2xl p-4 flex items-center gap-4 border border-yellow-100 dark:border-yellow-900/30"
          >
            <div className="w-12 h-12 bg-yellow-100 dark:bg-yellow-800 rounded-full flex items-center justify-center shrink-0" aria-hidden="true">
              <Award className="text-yellow-600 dark:text-yellow-400" size={24} />
            </div>
            <div>
              <h4 className="font-medium text-yellow-800 dark:text-yellow-200">Kontinuitäts-Abzeichen freigeschaltet!</h4>
              <p className="text-xs text-yellow-700 dark:text-yellow-300 mt-1">
                Du hast 7 Tage in Folge eingecheckt. Bleib weiter so konsequent!
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleShare}
            className="w-full py-2.5 rounded-2xl font-medium transition-all bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-200 hover:bg-opacity-90 active:bg-opacity-80 flex items-center justify-center gap-2 text-sm border border-yellow-200 dark:border-yellow-900/50"
          >
            <Share2 size={16} aria-hidden="true" />
            Abzeichen teilen
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleCheckIn}
          disabled={hasCheckedInToday || authLoading || !activeUid}
          className={`w-full py-3 rounded-2xl font-medium transition-all ${
            hasCheckedInToday
              ? 'bg-stone-100 dark:bg-stone-700 text-stone-400 dark:text-stone-400 cursor-not-allowed'
              : 'bg-stone-900 dark:bg-white text-white dark:text-stone-900 hover:bg-opacity-90 active:bg-opacity-80'
          }`}
        >
          {hasCheckedInToday ? "Heute bereits eingecheckt" : "Heute einchecken"}
        </button>
      )}
    </div>
  );
};
