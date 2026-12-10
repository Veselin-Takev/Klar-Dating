import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useMemo, useRef } from "react";
import { Activity, Flame, Heart, Snowflake, MessageCircle, RefreshCw } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";
import { melde } from "../lib/fehler";

interface MoodData {
  moodCategory: "harmonisch" | "intensiv" | "distanziert";
  score: number;
  comment: string;
}

function parseMoodData(raw: unknown): MoodData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const category = rec.moodCategory === 'harmonisch' || rec.moodCategory === 'intensiv' || rec.moodCategory === 'distanziert'
    ? rec.moodCategory
    : null;
  const score = typeof rec.score === 'number' && Number.isFinite(rec.score)
    ? Math.max(0, Math.min(100, Math.round(rec.score)))
    : null;
  const comment = typeof rec.comment === 'string' && rec.comment.trim() ? rec.comment : null;
  if (!category || score === null || !comment) return null;
  return { moodCategory: category, score, comment };
}

async function requestMoodMonitor(chats: string, signal?: AbortSignal): Promise<MoodData> {
  const res = await authFetch("/api/mood-monitor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chats }),
    signal,
  });

  if (!res.ok) {
    const errorData = await res.text().then(text => text ? JSON.parse(text) : {}).catch(() => ({})) as { error?: string };
    throw new Error(errorData.error || "Fehler beim Laden der Stimmungs-Analyse.");
  }

  const text = await res.text();
  const parsed = parseMoodData(text ? (JSON.parse(text) as unknown) : null);
  if (!parsed) throw new Error("Ungültige Antwort der Stimmungs-Analyse.");
  return parsed;
}

interface MonitorResult {
  uid: string;
  data: MoodData | null;
  error: string | null;
}

export function MoodMonitorWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [result, setResult] = useState<MonitorResult | null>(null);
  const [refreshingUid, setRefreshingUid] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const manualAbortRef = useRef<AbortController | null>(null);

  const recentChats = useMemo(() => {
    if (authLoading || !activeUid) return "";
    const chats = klarStorage.getItem("klar_recent_chats");
    return chats && chats.trim().length > 0 ? chats : "";
  }, [activeUid, authLoading]);

  const activeResult = activeUid && result && result.uid === activeUid ? result : null;
  const data = activeResult?.data ?? null;
  const error = activeResult?.error ?? null;
  const isLoading = Boolean(
    activeUid && (refreshingUid === activeUid || (recentChats.length > 0 && !activeResult)),
  );

  const fetchMoodData = async () => {
    if (!activeUid || isLoading) return;
    const seq = ++requestSeqRef.current;
    const chats = klarStorage.getItem("klar_recent_chats");
    if (!chats || chats.trim().length === 0) {
      setResult({ uid: activeUid, data: null, error: null });
      setRefreshingUid(null);
      return;
    }
    manualAbortRef.current?.abort();
    const controller = new AbortController();
    manualAbortRef.current = controller;
    setRefreshingUid(activeUid);
    try {
      const nextData = await requestMoodMonitor(chats, controller.signal);
      if (seq === requestSeqRef.current) {
        setResult({ uid: activeUid, data: nextData, error: null });
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      melde("MoodMonitorWidget", e);
      if (seq === requestSeqRef.current) {
        setResult({
          uid: activeUid,
          data: null,
          error: e instanceof Error ? e.message : "Stimmungs-Monitor konnte nicht geladen werden.",
        });
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setRefreshingUid(null);
      }
    }
  };

  useEffect(() => {
    if (authLoading || !activeUid || !recentChats) return;
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    void requestMoodMonitor(recentChats, controller.signal)
      .then((nextData) => {
        if (seq === requestSeqRef.current) {
          setResult({ uid: activeUid, data: nextData, error: null });
        }
      })
      .catch((e: unknown) => {
        if (e instanceof Error && e.name === 'AbortError') return;
        melde("MoodMonitorWidget", e);
        if (seq === requestSeqRef.current) {
          setResult({
            uid: activeUid,
            data: null,
            error: e instanceof Error ? e.message : "Stimmungs-Monitor konnte nicht geladen werden.",
          });
        }
      });
    return () => {
      requestSeqRef.current += 1;
      controller.abort();
      manualAbortRef.current?.abort();
    };
  }, [activeUid, authLoading, recentChats]);

  const getMoodConfig = (category: string) => {
    switch (category) {
      case "harmonisch":
        return {
          icon: <Heart size={24} className="text-emerald-500" />,
          color: "text-emerald-500",
          bg: "bg-emerald-50 dark:bg-emerald-500/10",
          border: "border-emerald-200 dark:border-emerald-800",
          label: "Harmonisch"
        };
      case "intensiv":
        return {
          icon: <Flame size={24} className="text-orange-500" />,
          color: "text-orange-500",
          bg: "bg-orange-50 dark:bg-orange-500/10",
          border: "border-orange-200 dark:border-orange-800",
          label: "Intensiv"
        };
      case "distanziert":
      default:
        return {
          icon: <Snowflake size={24} className="text-blue-500" />,
          color: "text-blue-500",
          bg: "bg-blue-50 dark:bg-blue-500/10",
          border: "border-blue-200 dark:border-blue-800",
          label: "Distanziert"
        };
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm h-full flex flex-col">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <Activity size={18} className="text-brand dark:text-brand-light" />
            Stimmungs-Monitor
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Sentiment-Analyse der letzten 5 Chats
          </p>
        </div>
        <button
          type="button"
          onClick={fetchMoodData}
          disabled={isLoading}
          aria-label="Neu analysieren"
          className="text-stone-400 hover:text-brand dark:hover:text-brand-light transition-colors p-1.5 bg-stone-100 dark:bg-stone-800 rounded-full disabled:opacity-50"
          title="Neu analysieren"
        >
          <RefreshCw size={16} aria-hidden="true" className={isLoading ? "opacity-50" : ""} />
        </button>
      </div>

      <div className="flex-1 flex flex-col justify-center">
        {isLoading && !data ? (
          <div className="flex flex-col items-center justify-center py-6 text-stone-500">
            <MessageCircle className=" mb-3 text-brand dark:text-brand-light" size={24} aria-hidden="true" />
            <p className="text-sm font-medium ">Lese zwischen den Zeilen...</p>
          </div>
        ) : error ? (
          <div role="alert" className="text-center py-4 text-sm text-stone-600 dark:text-stone-400 bg-stone-50 dark:bg-stone-800/50 rounded-xl">
            {error}
          </div>
        ) : !data ? (
          <div className="py-6 px-4 text-center bg-stone-50 dark:bg-stone-800/40 rounded-xl border border-stone-100 dark:border-stone-700">
            <MessageCircle size={24} className="mx-auto mb-2 text-stone-400 opacity-60" />
            <p className="text-xs font-medium text-stone-700 dark:text-stone-300">Noch keine aktiven Chats</p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-1 max-w-xs mx-auto">
              Sobald du Nachrichten austauschst, analysiert der KI-Monitor die Tonalität und Stimmung deiner Gespräche.
            </p>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={data.moodCategory}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col h-full"
            >
              {(() => {
                const config = getMoodConfig(data.moodCategory);
                return (
                  <div className={`rounded-xl p-4 flex items-center gap-4 border ${config.bg} ${config.border} mb-4`}>
                    <div className="bg-white dark:bg-stone-800 p-3 rounded-full shadow-sm">
                      {config.icon}
                    </div>
                    <div>
                      <h4 className={`text-lg font-bold ${config.color} uppercase tracking-wide`}>
                        {config.label}
                      </h4>
                      <div className="flex items-center gap-2 mt-1">
                        <div className="h-1.5 w-24 bg-stone-200 dark:bg-stone-700 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${data.score}%` }}
                            transition={{ duration: 1, ease: "easeOut" }}
                            className={`h-full ${config.color.replace('text-', 'bg-')}`}
                          />
                        </div>
                        <span className="text-xs font-bold text-stone-600 dark:text-stone-300">{data.score}/100</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700">
                <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed italic">
                  "{data.comment}"
                </p>
              </div>
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
