import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useMemo } from "react";
import { Sparkles, MessageCircle, ChevronRight, Activity } from "lucide-react";
import { motion } from "motion/react";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";
import { melde } from "../lib/fehler";

type Insight = {
  title: string;
  description: string;
  action: string;
};

function readReflectionDates(): unknown[] {
  const savedDates = klarStorage.getItem('klar_dating_history');
  if (!savedDates) return [];
  try {
    const parsed: unknown = JSON.parse(savedDates);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function sanitizeInsights(raw: unknown): Insight[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Insight => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const rec = item as Record<string, unknown>;
    return (
      typeof rec.title === "string" &&
      typeof rec.description === "string" &&
      typeof rec.action === "string"
    );
  });
}

async function requestReflectionInsights(dates: unknown[], signal?: AbortSignal): Promise<Insight[]> {
  const res = await authFetch("/api/reflection-insight", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dates: dates.slice(-7) }),
    signal,
  });
  if (!res.ok) return [];
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  return sanitizeInsights((data as Record<string, unknown>).insights);
}

export function ReflectionInsightDashboard() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const reflectionDates = useMemo<unknown[]>(() => {
    if (authLoading || !activeUid) return [];
    return readReflectionDates();
  }, [activeUid, authLoading]);

  const [fetched, setFetched] = useState<{ uid: string; insights: Insight[] } | null>(null);

  useEffect(() => {
    if (authLoading || !activeUid || reflectionDates.length === 0) return;
    let active = true;
    const controller = new AbortController();
    void requestReflectionInsights(reflectionDates, controller.signal)
      .then((nextInsights) => {
        if (active) setFetched({ uid: activeUid, insights: nextInsights });
      })
      .catch((e) => {
        if (e instanceof Error && e.name === 'AbortError') return;
        melde("ReflectionInsightDashboard", e);
        if (active) setFetched({ uid: activeUid, insights: [] });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeUid, authLoading, reflectionDates]);

  const hasHistory = !authLoading && Boolean(activeUid) && reflectionDates.length > 0;
  const activeFetched = activeUid && fetched && fetched.uid === activeUid ? fetched : null;
  const isLoading = hasHistory && !activeFetched;
  const insights = activeFetched?.insights ?? [];

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-5 shadow-sm h-full flex flex-col">
      <div className="flex items-center gap-2 mb-4">
        <div className="bg-indigo-50 dark:bg-indigo-900/30 p-2 rounded-xl text-indigo-500">
          <Sparkles size={18} />
        </div>
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">Reflection Insights</h3>
          <p className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">Kommunikationstipps</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-3 pr-1 hide-scrollbar">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-6 h-full">
            <Activity className=" text-indigo-500 mb-2" size={24} />
            <p className="text-xs text-stone-500 ">Analysiere Tagebuch...</p>
          </div>
        ) : insights.length > 0 ? (
          insights.map((insight, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.1 }}
              className="bg-stone-50 dark:bg-stone-800/50 p-4 rounded-2xl border border-stone-100 dark:border-stone-700"
            >
              <h4 className="text-sm font-semibold text-stone-900 dark:text-stone-100 mb-1 flex items-center gap-1.5">
                <MessageCircle size={14} className="text-indigo-500" />
                {insight.title}
              </h4>
              <p className="text-xs text-stone-600 dark:text-stone-400 mb-3 leading-relaxed">
                {insight.description}
              </p>
              <div className="bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 px-3 py-2 rounded-xl text-xs font-medium flex items-start gap-2">
                <ChevronRight size={14} className="mt-0.5 shrink-0" />
                <span>{insight.action}</span>
              </div>
            </motion.div>
          ))
        ) : (
          <div className="text-center py-8 text-stone-500 dark:text-stone-400 text-sm">
            Nicht genug Daten für Insights.
          </div>
        )}
      </div>
    </div>
  );
}
