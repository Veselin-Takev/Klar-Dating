import { useState, useEffect } from 'react';
import { Send, Zap, AlertCircle } from 'lucide-react';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../lib/AuthContext';

interface ActivityStats {
  contactsSent: number;
  connectionsMade: number;
}

export function ActivitySummaryWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [zustand, setZustand] = useState<'lade' | 'fehler' | 'erfolg' | 'offline'>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'lade'
  );
  const [stats, setStats] = useState<ActivityStats | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    let controller: AbortController | null = null;

    const fetchStats = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (active) setZustand('offline');
        return;
      }
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await authFetch('/api/stats/activity', {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error('Fehler beim Laden der Statistiken.');
        }
        const text = await res.text();
        const parsed: unknown = text ? JSON.parse(text) : {};
        const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
        const contactsSent = typeof record.contactsSent === 'number' && Number.isFinite(record.contactsSent)
          ? Math.max(0, record.contactsSent)
          : 0;
        const connectionsMade = typeof record.connectionsMade === 'number' && Number.isFinite(record.connectionsMade)
          ? Math.max(0, record.connectionsMade)
          : 0;
        if (!active) return;
        setStats({ contactsSent, connectionsMade });
        setZustand('erfolg');
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        console.warn(err);
        setErrorMsg(err instanceof Error ? err.message : 'Unbekannter Fehler.');
        setZustand('fehler');
      }
    };

    const handleOffline = () => {
      controller?.abort();
      if (active) setZustand('offline');
    };
    const handleOnline = () => {
      if (active) {
        setZustand('lade');
        void fetchStats();
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    if (typeof navigator === 'undefined' || navigator.onLine) {
      void fetchStats();
    }

    return () => {
      active = false;
      controller?.abort();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [retryTick, activeUid, authLoading]);

  if (zustand === 'lade') {
    return (
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm h-[140px] flex flex-col justify-center gap-4">
        <div className="flex gap-4">
          <div className="flex-1 space-y-2">
            <div className="h-4 bg-stone-100 dark:bg-stone-700 animate-pulse rounded w-1/2"></div>
            <div className="h-8 bg-stone-100 dark:bg-stone-700 animate-pulse rounded w-3/4"></div>
          </div>
          <div className="flex-1 space-y-2">
            <div className="h-4 bg-stone-100 dark:bg-stone-700 animate-pulse rounded w-1/2"></div>
            <div className="h-8 bg-stone-100 dark:bg-stone-700 animate-pulse rounded w-3/4"></div>
          </div>
        </div>
      </div>
    );
  }

  if (zustand === 'offline') {
    return (
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm h-[140px] flex flex-col justify-center items-center text-center">
        <AlertCircle size={24} className="text-stone-400 mb-2" aria-hidden="true" />
        <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
          Du bist offline.
        </p>
        <p className="text-xs text-stone-500">
          Stelle eine Verbindung her, um deine Aktivitäten zu sehen.
        </p>
      </div>
    );
  }

  if (zustand === 'fehler' || !stats) {
    return (
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm h-[140px] flex flex-col justify-center items-center text-center">
        <AlertCircle size={24} className="text-orange-500 mb-2" aria-hidden="true" />
        <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
          {errorMsg}
        </p>
        <button
          type="button"
          onClick={() => {
            setZustand('lade');
            setRetryTick(tick => tick + 1);
          }}
          className="mt-2 text-xs font-semibold text-brand hover:underline"
        >
          Erneut versuchen
        </button>
      </div>
    );
  }

  const { contactsSent, connectionsMade } = stats;
  // Rule 5: Leerzustand mit sinnvollem nächsten Schritt
  const isEmpty = contactsSent === 0 && connectionsMade === 0;

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm relative overflow-hidden">
      <div className="absolute top-0 right-0 w-32 h-32 bg-brand/5 dark:bg-brand-light/5 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>

      <div className="flex items-center gap-2 mb-4 z-10 relative">
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">
          Deine Aktivität (Letzte 7 Tage)
        </h3>
      </div>

      {isEmpty ? (
        <div className="text-center py-2 z-10 relative">
          <p className="text-sm text-stone-600 dark:text-stone-300 mb-2 font-medium">
            Noch keine Aktivität in den letzten 7 Tagen.
          </p>
          <p className="text-xs text-stone-500">
            Nutze deine Kontakte, um neue Menschen kennenzulernen. Jeder Tag bietet 8 neue Chancen.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 z-10 relative">
          <div className="bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700 flex flex-col">
            <div className="flex items-center gap-1.5 text-stone-500 dark:text-stone-400 mb-1">
              <Send size={14} aria-hidden="true" />
              <span className="text-xs font-medium uppercase tracking-wider">Kontakte</span>
            </div>
            <div className="flex items-end gap-1.5">
              <span className="text-3xl font-serif font-medium text-stone-900 dark:text-stone-100 leading-none">
                {contactsSent}
              </span>
              <span className="text-[10px] text-stone-500 dark:text-stone-400 mb-1 font-medium">gesendet</span>
            </div>
          </div>

          <div className="bg-brand/5 dark:bg-brand-light/5 rounded-xl p-3 border border-brand/10 dark:border-brand-light/10 flex flex-col">
            <div className="flex items-center gap-1.5 text-brand dark:text-brand-light mb-1">
              <Zap size={14} aria-hidden="true" />
              <span className="text-xs font-medium uppercase tracking-wider">Verbindungen</span>
            </div>
            <div className="flex items-end gap-1.5">
              <span className="text-3xl font-serif font-medium text-brand dark:text-brand-light leading-none">
                {connectionsMade}
              </span>
              <span className="text-[10px] text-brand/70 dark:text-brand-light/70 mb-1 font-medium">erfolgreich</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
