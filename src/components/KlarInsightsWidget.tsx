import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../lib/AuthContext';
import { authFetch } from '../lib/authFetch';
import { getCalendarDayDiff } from '../lib/isoWeek';
import { Lightbulb } from 'lucide-react';
import { Antworttext } from './Antworttext';

const GENERISCHE_TIPPS = [
  "Stelle offene Fragen (W-Fragen), die nicht mit 'Ja' oder 'Nein' beantwortet werden können, um den Fluss zu halten.",
  "Beziehe dich auf ein konkretes Detail im Profil deines Gegenübers – das zeigt echtes Interesse.",
  "Qualität vor Quantität: Nimm dir Zeit für deine Antworten, statt schnell zu reagieren.",
  "Ehrlichkeit gewinnt: Es ist völlig okay zuzugeben, wenn du mal nicht weißt, was du schreiben sollst.",
  "Finde Gemeinsamkeiten, aber feiere auch Unterschiede – sie machen das Gespräch erst spannend.",
  "Lass dem anderen Raum zum Antworten. Vermeide es, künstlichen Druck durch Nachfragen aufzubauen."
];

export function KlarInsightsWidget() {
  const { user } = useAuth();
  type InsightsData = {
    connectionsMade: number;
    icebreakerScore: number | null;
    kiErlaubt: boolean;
    icebreakerFeedback?: string | null;
  };
  type FetchState = {
    key: string | null;
    data: InsightsData | null;
    error: string | null;
  };
  const [fetchState, setFetchState] = useState<FetchState>({ key: null, data: null, error: null });
  const [retryTick, setRetryTick] = useState(0);
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));

  // Wähle einen Tipp deterministisch basierend auf dem aktuellen Tag,
  // damit er nicht bei jedem Render springt, aber täglich wechselt.
  const tagesTipp = useMemo(() => {
    const heute = new Date();
    const tagDesJahres = Math.max(0, getCalendarDayDiff(new Date(heute.getFullYear(), 0, 1), heute));
    return GENERISCHE_TIPPS[tagDesJahres % GENERISCHE_TIPPS.length];
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const currentUid = user?.uid ?? null;
  const fetchKey = currentUid ? `${currentUid}:${retryTick}` : null;

  useEffect(() => {
    if (!fetchKey || isOffline) return;

    let mounted = true;

    authFetch("/api/stats/klar-insights")
      .then(async res => {
        if (!res.ok) throw new Error("Netzwerkfehler");
        const text = await res.text();
        return text ? (JSON.parse(text) as unknown) : null;
      })
      .then(parsed => {
        if (!parsed || typeof parsed !== 'object') throw new Error("Ungültige Insight-Antwort");
        const value = parsed as Record<string, unknown>;
        if (
          typeof value.connectionsMade !== 'number' ||
          !Number.isFinite(value.connectionsMade) ||
          (value.icebreakerScore !== null && (typeof value.icebreakerScore !== 'number' || !Number.isFinite(value.icebreakerScore))) ||
          typeof value.kiErlaubt !== 'boolean'
        ) {
          throw new Error("Ungültige Insight-Antwort");
        }
        const normalized: InsightsData = {
          connectionsMade: Math.max(0, value.connectionsMade),
          icebreakerScore: value.icebreakerScore,
          kiErlaubt: value.kiErlaubt,
          icebreakerFeedback: typeof value.icebreakerFeedback === 'string' ? value.icebreakerFeedback : null,
        };
        if (mounted) {
          setFetchState({ key: fetchKey, data: normalized, error: null });
        }
      })
      .catch((err: unknown) => {
        if (mounted) {
          setFetchState({
            key: fetchKey,
            data: null,
            error: err instanceof Error ? err.message : "Fehler beim Laden",
          });
        }
      });

    return () => { mounted = false; };
  }, [fetchKey, isOffline]);

  const isLoading = Boolean(fetchKey) && !isOffline && fetchState.key !== fetchKey;
  const data = fetchKey && fetchState.key === fetchKey ? fetchState.data : null;
  const error = fetchKey && fetchState.key === fetchKey ? fetchState.error : null;

  if (isOffline) {
    return (
      <div className="bg-stone-50 dark:bg-stone-800 rounded-[24px] p-6 text-center border border-stone-200 dark:border-stone-700">
        <p className="text-stone-500 font-medium">Du bist offline. Insights nicht verfügbar.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="bg-stone-50 dark:bg-stone-800 rounded-[24px] p-6 text-center border border-amber-200 dark:border-amber-900">
        <p className="text-amber-700 dark:text-amber-400 mb-3 font-medium">Verbindung fehlgeschlagen</p>
        <button type="button" onClick={() => setRetryTick(tick => tick + 1)} className="px-4 py-2 bg-stone-200 dark:bg-stone-700 text-stone-800 dark:text-stone-200 rounded-full text-sm font-medium hover:bg-stone-300 dark:hover:bg-stone-600 transition-colors">
          Erneut versuchen
        </button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="bg-stone-50 dark:bg-stone-800 rounded-[24px] p-6 border border-stone-200 dark:border-stone-700 flex flex-col gap-4 ">
        <div className="h-6 bg-stone-200 dark:bg-stone-700 rounded-md w-1/3"></div>
        <div className="h-16 bg-stone-200 dark:bg-stone-700 rounded-xl w-full"></div>
      </div>
    );
  }

  if (!data || (data.connectionsMade === 0 && data.icebreakerScore === null)) {
    return (
      <div className="bg-stone-50 dark:bg-stone-800 rounded-[24px] p-6 flex flex-col items-center text-center border border-stone-200 dark:border-stone-700">
        <h3 className="text-lg font-medium text-stone-900 dark:text-stone-100 mb-2">Klar Insights</h3>
        <p className="text-stone-600 dark:text-stone-400 text-sm mb-4">
          Noch keine Gespräche diese Woche. Schreibe jemanden an, um hier deine Auswertung zu sehen.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-stone-50 dark:bg-stone-800 rounded-[24px] p-6 border border-stone-200 dark:border-stone-700">
      <h3 className="text-lg font-medium text-stone-900 dark:text-stone-100 mb-6">Deine Woche</h3>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-stone-950 rounded-[16px] p-5 border border-stone-100 dark:border-stone-700">
          <p className="text-xs text-stone-500 mb-2 uppercase tracking-wide font-semibold">Geführte Gespräche</p>
          <p className="text-4xl font-serif text-stone-900 dark:text-stone-100">{data.connectionsMade}</p>
        </div>

        {data.kiErlaubt ? (
          <div className="bg-white dark:bg-stone-950 rounded-[16px] p-5 border border-stone-100 dark:border-stone-700">
            <p className="text-xs text-stone-500 mb-2 uppercase tracking-wide font-semibold">Icebreaker Qualität</p>
            {data.icebreakerScore !== null ? (
              <>
                <div className="flex items-baseline gap-1 mb-2">
                  <span className="text-4xl font-serif text-stone-900 dark:text-stone-100">{data.icebreakerScore}</span>
                  <span className="text-sm font-medium text-stone-400">/ 5</span>
                </div>
                {data.icebreakerFeedback && (
                  <div className="text-sm text-stone-700 dark:text-stone-400 mt-3 leading-relaxed">
                    <Antworttext text={data.icebreakerFeedback} />
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-stone-600 dark:text-stone-400 mt-2">Noch nicht genug Daten für eine Bewertung.</p>
            )}
          </div>
        ) : (
          <div className="bg-stone-100 dark:bg-stone-800 rounded-[16px] p-5 border border-stone-200 dark:border-stone-700 opacity-80 flex flex-col justify-center">
            <p className="text-xs text-stone-500 mb-2 uppercase tracking-wide font-semibold">Auswertung pausiert</p>
            <p className="text-sm text-stone-600 dark:text-stone-400">Du hast der KI-Auswertung in den Einstellungen nicht zugestimmt.</p>
          </div>
        )}
      </div>

      <div className="mt-4 bg-brand/5 dark:bg-brand-light/5 border border-brand/20 dark:border-brand-light/20 rounded-[16px] p-5 flex gap-4 items-start">
        <div className="p-2 bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light rounded-full shrink-0">
          <Lightbulb size={20} aria-hidden="true" />
        </div>
        <div>
          <p className="text-xs text-brand dark:text-brand-light mb-1 uppercase tracking-wide font-semibold">Tipp des Tages</p>
          <p className="text-sm text-stone-800 dark:text-stone-200 leading-relaxed">{tagesTipp}</p>
        </div>
      </div>
    </div>
  );
}
