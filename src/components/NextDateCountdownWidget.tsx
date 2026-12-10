import { DATE_PLANS_CHANGED_EVENT, fetchDatePlans } from '../lib/datePlans';
import { useState, useEffect } from 'react';
import { CalendarClock, Heart } from 'lucide-react';

export function NextDateCountdownWidget() {
  const [uiError, setUiError] = useState<string | null>(null);

  const [timeLeft, setTimeLeft] = useState<{days: number, hours: number} | null>(null);
  const [nextDateName, setNextDateName] = useState<string>('');

  useEffect(() => {
    let active = true;
    const checkNextDate = async (forceRefresh = false) => {
      try {
        const dates = await fetchDatePlans(forceRefresh);
        if (!active) return;
        const now = Date.now();
        const futureDates = dates
          .map(d => ({ ...d, ts: Date.parse(d.date) }))
          .filter(d => Number.isFinite(d.ts) && d.ts > now)
          .sort((a, b) => a.ts - b.ts);
        const next = futureDates[0];
        if (!next) { setTimeLeft(null); setUiError(null); return; }
        setNextDateName(next.matchName);
        const diffTime = Math.max(0, next.ts - now);
        setTimeLeft({ days: Math.floor(diffTime / (1000 * 60 * 60 * 24)), hours: Math.floor((diffTime % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)) });
        setUiError(null);
      } catch (e) {
        console.warn(e);
        if (active) setUiError('Date-Kalender konnte nicht geladen werden.');
      }
    };
    void checkNextDate(false);
    const handlePlansChanged = () => { void checkNextDate(true); };
    window.addEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
    const interval = window.setInterval(() => void checkNextDate(false), 60 * 60 * 1000);
    return () => {
      active = false;
      window.removeEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
      window.clearInterval(interval);
    };
  }, []);

  if (!timeLeft) return null;

  return (
    <div className="bg-gradient-to-br from-brand to-rose-600 dark:from-brand dark:to-rose-700 border border-brand/20 rounded-3xl p-6 shadow-md text-white relative overflow-hidden">
      {uiError && <div className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="absolute -top-10 -right-10 w-32 h-32 bg-white/10 rounded-full blur-2xl pointer-events-none"></div>

      <div className="flex items-center gap-2 mb-2 relative z-10">
        <CalendarClock size={20} className="opacity-80" aria-hidden="true" />
        <h3 className="font-semibold text-sm">Vorfreude-Timer</h3>
      </div>

      <div className="relative z-10">
        <p className="text-xs opacity-90 mb-4">Date mit {nextDateName} in...</p>

        <div className="flex gap-4">
          <div className="text-center">
            <span className="text-3xl font-bold block leading-none">{timeLeft.days}</span>
            <span className="text-[10px] uppercase tracking-wider opacity-80">Tage</span>
          </div>
          <div className="text-center">
            <span className="text-3xl font-bold block leading-none">:</span>
          </div>
          <div className="text-center">
            <span className="text-3xl font-bold block leading-none">{timeLeft.hours}</span>
            <span className="text-[10px] uppercase tracking-wider opacity-80">Stunden</span>
          </div>
        </div>

        <div className="mt-5 bg-white/10 p-3 rounded-xl  border border-white/10 flex items-start gap-2">
          <Heart size={14} className="mt-0.5 shrink-0 text-rose-200 fill-current" aria-hidden="true" />
          <p className="text-xs opacity-95">"Bleib du selbst. Das ist mehr als genug."</p>
        </div>
      </div>
    </div>
  );
}
