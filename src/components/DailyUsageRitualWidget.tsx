import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useRef } from 'react';
import { Clock } from 'lucide-react';

function toLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function loadInitialUsageSeconds(): number {
  const todayStr = toLocalDateKey();
  const storedDate = klarStorage.getItem('klar_usage_date');
  const storedSeconds = parseInt(klarStorage.getItem('klar_usage_seconds') || '0', 10);

  if (storedDate === todayStr && Number.isFinite(storedSeconds) && storedSeconds >= 0) {
    return storedSeconds;
  }
  klarStorage.setItem('klar_usage_date', todayStr);
  klarStorage.setItem('klar_usage_seconds', '0');
  return 0;
}

export function DailyUsageRitualWidget() {
  const [secondsToday, setSecondsToday] = useState<number>(loadInitialUsageSeconds);
  const secondsRef = useRef<number>(secondsToday);
  const currentDateRef = useRef<string>(toLocalDateKey());

  useEffect(() => {
    const interval = setInterval(() => {
      const todayStr = toLocalDateKey();
      if (todayStr !== currentDateRef.current) {
        currentDateRef.current = todayStr;
        secondsRef.current = 0;
        klarStorage.setItem('klar_usage_date', todayStr);
        klarStorage.setItem('klar_usage_seconds', '0');
        setSecondsToday(0);
        return;
      }
      const next = secondsRef.current + 1;
      secondsRef.current = next;
      klarStorage.setItem('klar_usage_seconds', next.toString());
      setSecondsToday(next);
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const minutes = Math.floor(secondsToday / 60);
  const recommendedMax = 15;
  const isOverLimit = minutes >= recommendedMax;

  const progressPercentage = Math.min((minutes / recommendedMax) * 100, 100);

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm flex flex-col relative overflow-hidden">
      <div className="flex items-center gap-2 mb-3">
        <Clock size={16} className="text-brand dark:text-brand-light" />
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">
          Dein Tages-Ritual
        </h3>
      </div>

      <p className="text-xs text-stone-500 dark:text-stone-400 mb-4 font-medium leading-relaxed">
        Klar funktioniert am besten als kurzes, tägliches Ritual. Wir empfehlen maximal {recommendedMax} Minuten am Tag, um fokussiert zu bleiben.
      </p>

      <div className="flex items-end gap-2 mb-4">
        <span className="text-4xl font-serif font-medium text-stone-900 dark:text-stone-100 leading-none">
          {minutes}
        </span>
        <span className="text-sm text-stone-500 dark:text-stone-400 font-medium mb-1">
          Minuten heute
        </span>
      </div>

      <div className="w-full bg-stone-100 dark:bg-stone-800 h-2 rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-500 ${isOverLimit ? 'bg-orange-500' : 'bg-brand dark:bg-brand-light'}`}
          style={{ width: `${progressPercentage}%` }}
        />
      </div>

      {isOverLimit && (
        <p className="mt-3 text-xs text-orange-600 dark:text-orange-400 font-medium">
          Tageslimit erreicht. Zeit für eine Pause im echten Leben.
        </p>
      )}
    </div>
  );
}
