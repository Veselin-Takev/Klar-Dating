import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useMemo } from "react";
import { Sparkles, Brain, Lightbulb, TrendingUp } from "lucide-react";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";

interface MoodInsightData {
  summary: string;
  tip: string;
}

const STARTER_INSIGHT: MoodInsightData = {
  summary: "Du stehst noch am Anfang! Je mehr Dates du loggst, desto besser werden die Insights.",
  tip: "Geh entspannt in deine nächsten Dates und sei du selbst."
};

const FALLBACK_INSIGHT: MoodInsightData = {
  summary: "Deine Stimmung war in letzter Zeit positiv und fokussiert.",
  tip: "Achte beim nächsten Date auf gemeinsame Werte und offene Kommunikation."
};

function readMoodHistoryDates(): unknown[] {
  const savedDates = klarStorage.getItem('klar_dating_history');
  if (!savedDates) return [];
  try {
    const parsed: unknown = JSON.parse(savedDates);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function requestMoodInsight(dates: unknown[], signal?: AbortSignal): Promise<MoodInsightData> {
  const res = await authFetch("/api/mood-insight", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dates: dates.slice(-5) }),
    signal,
  });
  if (!res.ok) throw new Error("API error");
  const text = await res.text();
  const parsed: unknown = text ? JSON.parse(text) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return FALLBACK_INSIGHT;
  }
  const rec = parsed as Record<string, unknown>;
  const summary = typeof rec.summary === "string" ? rec.summary.trim() : "";
  const tip = typeof rec.tip === "string" ? rec.tip.trim() : "";
  if (!summary || !tip) return FALLBACK_INSIGHT;
  return { summary, tip };
}

export function MoodInsightWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const historyDates = useMemo<unknown[]>(() => {
    if (authLoading || !activeUid) return [];
    return readMoodHistoryDates();
  }, [activeUid, authLoading]);

  const [fetched, setFetched] = useState<{ uid: string; data: MoodInsightData } | null>(null);

  useEffect(() => {
    if (authLoading || !activeUid || historyDates.length < 2) return;
    let active = true;
    const controller = new AbortController();
    void requestMoodInsight(historyDates, controller.signal)
      .then((data) => {
        if (active) setFetched({ uid: activeUid, data });
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (active) setFetched({ uid: activeUid, data: FALLBACK_INSIGHT });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeUid, authLoading, historyDates]);

  const hasEnoughHistory = !authLoading && Boolean(activeUid) && historyDates.length >= 2;
  const activeFetched = activeUid && fetched && fetched.uid === activeUid ? fetched.data : null;
  const isLoading = hasEnoughHistory && !activeFetched;
  const insight: MoodInsightData | null = hasEnoughHistory ? activeFetched : STARTER_INSIGHT;

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-5 shadow-sm h-full flex flex-col justify-center">
      <div className="flex items-center gap-2 mb-4">
        <div className="bg-brand/10 dark:bg-brand-light/10 p-2 rounded-xl text-brand dark:text-brand-light">
          <Brain size={18} />
        </div>
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">Mood-Insight</h3>
          <p className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">KI-Analyse deiner Woche</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center py-6">
          <Sparkles className=" text-brand dark:text-brand-light mb-2" size={20} />
          <p className="text-xs text-stone-500 ">Analysiere Tagebuch...</p>
        </div>
      ) : insight ? (
        <div className="space-y-4">
          <div className="bg-stone-50 dark:bg-stone-800/50 p-3.5 rounded-2xl border border-stone-100 dark:border-stone-700">
            <div className="flex items-center gap-1.5 text-stone-900 dark:text-stone-100 mb-1">
              <TrendingUp size={14} className="text-indigo-500" />
              <h4 className="text-xs font-bold">Trend der Woche</h4>
            </div>
            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              {insight.summary}
            </p>
          </div>

          <div className="bg-brand/5 dark:bg-brand-light/5 p-3.5 rounded-2xl border border-brand/10 dark:border-brand-light/10">
            <div className="flex items-center gap-1.5 text-brand dark:text-brand-light mb-1">
              <Lightbulb size={14} />
              <h4 className="text-xs font-bold">Tipp fürs nächste Date</h4>
            </div>
            <p className="text-xs text-stone-700 dark:text-stone-300 leading-relaxed font-medium italic">
              "{insight.tip}"
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
