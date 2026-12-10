import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CalendarClock, MapPin, Clock, ShieldCheck, Play, Square, BellRing } from 'lucide-react';
import { hapticFeedback, HAPTIC_PATTERNS } from '../lib/haptics';
import { useAuth } from '../lib/AuthContext';
import { parseSafeTimerState, type SafeTimerState } from '../lib/storageParsers';

function formatSafeRemaining(endTime: number, nowMs: number): string {
  const diff = Math.max(0, endTime - nowMs);
  const m = Math.floor(diff / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function SafeDatePlannerWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [isOpen, setIsOpen] = useState(false);
  const [person, setPerson] = useState('');
  const [location, setLocation] = useState('');
  const [timerType, setTimerType] = useState<'arrival' | 'home'>('arrival');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [storageTick, setStorageTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const onStorage = () => {
      setNowMs(Date.now());
      setStorageTick((t) => t + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const parsedTimer = useMemo(() => {
    void storageTick;
    if (authLoading || !activeUid) {
      return { timer: null as SafeTimerState | null, isExpiredOrCorrupt: false };
    }
    return parseSafeTimerState(klarStorage.getItem('klar_safe_timer'), nowMs);
  }, [activeUid, authLoading, storageTick, nowMs]);

  const activeTimer = parsedTimer.timer;
  const timeLeft = activeTimer ? formatSafeRemaining(activeTimer.endTime, nowMs) : '';

  useEffect(() => {
    if (authLoading || !activeUid) return;
    if (parsedTimer.isExpiredOrCorrupt) {
      klarStorage.removeItem('klar_safe_timer');
    }
  }, [activeUid, authLoading, parsedTimer.isExpiredOrCorrupt]);

  useEffect(() => {
    if (!activeTimer || authLoading || !activeUid) return;
    const interval = setInterval(() => {
      const now = Date.now();
      const diff = activeTimer.endTime - now;
      if (diff <= 0) {
        const locationSuffix = activeTimer.location ? ` – ${activeTimer.location}` : '';
        const event = new CustomEvent('klar-in-app-notification', {
          detail: {
            title: "Sicherheits-Timer abgelaufen",
            body: `Dein Timer für ${activeTimer.type === 'arrival' ? 'Ankunft' : 'Heimweg'} (${activeTimer.person}${locationSuffix}) ist abgelaufen. Melde dich bei deinen Liebsten!`
          }
        });
        window.dispatchEvent(event);
        hapticFeedback(HAPTIC_PATTERNS.ERROR);
        klarStorage.removeItem('klar_safe_timer');
        setNowMs(now);
        setStorageTick((t) => t + 1);
      } else {
        setNowMs(now);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [activeTimer, activeUid, authLoading]);

  const startTimer = () => {
    if (authLoading || !activeUid) return;
    const trimmedPerson = person.trim();
    if (!trimmedPerson) return;
    const trimmedLocation = location.trim();
    const clampedMinutes = Math.min(120, Math.max(5, Math.round(durationMinutes)));
    const now = Date.now();
    const endTime = now + clampedMinutes * 60000;
    const newTimer: SafeTimerState = {
      endTime,
      type: timerType,
      person: trimmedPerson,
      ...(trimmedLocation ? { location: trimmedLocation } : {}),
    };
    klarStorage.setItem('klar_safe_timer', JSON.stringify(newTimer));
    setNowMs(now);
    setStorageTick((t) => t + 1);
    setIsOpen(false);
    hapticFeedback(HAPTIC_PATTERNS.SUCCESS);
  };

  const stopTimer = () => {
    if (authLoading || !activeUid) return;
    klarStorage.removeItem('klar_safe_timer');
    setStorageTick((t) => t + 1);
    hapticFeedback(HAPTIC_PATTERNS.LIGHT_TAP);
  };

  return (
    <div className="bg-white dark:bg-stone-800 rounded-3xl p-6 shadow-sm border border-stone-100 dark:border-stone-700">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="bg-teal-100 dark:bg-teal-900/30 p-2 rounded-xl">
            <ShieldCheck size={20} className="text-teal-600 dark:text-teal-400" />
          </div>
          <div>
            <h3 className="font-bold text-stone-900 dark:text-stone-100 text-sm">Safe-Date Planer</h3>
            <p className="text-xs text-stone-500 dark:text-stone-400">Timer für deine Sicherheit</p>
          </div>
        </div>
        {!activeTimer && (
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline px-2 py-1"
          >
            {isOpen ? 'Abbrechen' : 'Neu'}
          </button>
        )}
      </div>

      <AnimatePresence>
        {isOpen && !activeTimer && (
          <motion.div
            key="safe-date-form"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="space-y-3 mb-2">
              <div className="flex items-center gap-2 bg-stone-50 dark:bg-stone-800/50 p-2 rounded-xl border border-stone-200 dark:border-stone-700">
                <CalendarClock size={16} className="text-stone-400 shrink-0 ml-1" />
                <input
                  type="text"
                  aria-label="Name der Begleitung"
                  placeholder="Date mit..."
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                  className="w-full bg-transparent text-sm focus:outline-none dark:text-white"
                />
              </div>
              <div className="flex items-center gap-2 bg-stone-50 dark:bg-stone-800/50 p-2 rounded-xl border border-stone-200 dark:border-stone-700">
                <MapPin size={16} className="text-stone-400 shrink-0 ml-1" />
                <input
                  type="text"
                  aria-label="Treffpunkt"
                  placeholder="Wo trefft ihr euch?"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full bg-transparent text-sm focus:outline-none dark:text-white"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  aria-pressed={timerType === 'arrival'}
                  onClick={() => setTimerType('arrival')}
                  className={`flex-1 py-2 text-xs font-medium rounded-xl border transition-colors ${timerType === 'arrival' ? 'bg-teal-50 border-teal-200 text-teal-700 dark:bg-teal-900/20 dark:border-teal-700/50 dark:text-teal-400' : 'bg-white border-stone-200 dark:bg-stone-800 dark:border-stone-700'}`}
                >
                  Ankunft
                </button>
                <button
                  type="button"
                  aria-pressed={timerType === 'home'}
                  onClick={() => setTimerType('home')}
                  className={`flex-1 py-2 text-xs font-medium rounded-xl border transition-colors ${timerType === 'home' ? 'bg-teal-50 border-teal-200 text-teal-700 dark:bg-teal-900/20 dark:border-teal-700/50 dark:text-teal-400' : 'bg-white border-stone-200 dark:bg-stone-800 dark:border-stone-700'}`}
                >
                  Heimweg
                </button>
              </div>

              <div className="flex items-center gap-3 bg-stone-50 dark:bg-stone-800/50 p-2 rounded-xl border border-stone-200 dark:border-stone-700">
                <Clock size={16} className="text-stone-400 shrink-0 ml-1" />
                <input
                  type="range"
                  aria-label="Dauer in Minuten"
                  min="5"
                  max="120"
                  step="5"
                  value={durationMinutes}
                  onChange={(e) => {
                    const next = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(next)) setDurationMinutes(Math.min(120, Math.max(5, next)));
                  }}
                  className="flex-1"
                />
                <span className="text-xs font-medium text-stone-600 dark:text-stone-300 w-12 text-right">
                  {durationMinutes} Min
                </span>
              </div>

              <button
                type="button"
                onClick={startTimer}
                disabled={!person.trim()}
                className="w-full py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                <Play size={16} className="fill-current" />
                Timer starten
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {activeTimer && (
        <div className="bg-teal-50 dark:bg-teal-900/10 border border-teal-200 dark:border-teal-800/50 rounded-2xl p-4 flex flex-col items-center justify-center relative overflow-hidden">
          <div className="absolute top-0 right-0 p-2 opacity-10">
            <BellRing size={64} className="text-teal-500" />
          </div>
          <div className="text-xs font-medium text-teal-600 dark:text-teal-400 uppercase tracking-wider mb-1 z-10">
            {activeTimer.type === 'arrival' ? 'Ankunft-Check' : 'Heimweg-Check'}
          </div>
          <div className="text-3xl font-bold text-teal-700 dark:text-teal-300 tracking-tight font-mono mb-1 z-10">
            {timeLeft}
          </div>
          <div className="text-sm font-medium text-stone-600 dark:text-stone-400 mb-1 z-10">
            Date mit {activeTimer.person}
          </div>
          {activeTimer.location && (
            <div className="text-xs text-stone-500 dark:text-stone-400 flex items-center gap-1 mb-4 z-10">
              <MapPin size={12} aria-hidden="true" />
              <span>{activeTimer.location}</span>
            </div>
          )}

          <button
            type="button"
            onClick={stopTimer}
            className={`bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 px-6 py-2 rounded-full text-xs font-semibold flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors z-10 shadow-sm${activeTimer.location ? '' : ' mt-3'}`}
          >
            <Square size={12} className="fill-current text-rose-500" />
            Sicher angekommen
          </button>
        </div>
      )}

      {!isOpen && !activeTimer && (
        <div className="text-center py-4 bg-stone-50 dark:bg-stone-800/50 rounded-2xl border border-stone-100 dark:border-stone-700">
          <p className="text-xs text-stone-500 dark:text-stone-400">Kein aktiver Timer.</p>
        </div>
      )}
    </div>
  );
}
