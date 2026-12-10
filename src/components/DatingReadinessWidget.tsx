import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect } from "react";
import { useAuth } from "../lib/AuthContext";
import { Sparkles, Brain, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { melde } from "../lib/fehler";

interface ReadinessData {
  wisdom: string;
  actionableAdvice: string;
}

export function DatingReadinessWidget() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const [state, setState] = useState<{
    uid: string | null;
    data: ReadinessData | null;
    error: boolean;
    uiError: string | null;
  }>({ uid: null, data: null, error: false, uiError: null });

  const isLoading = uid !== null && state.uid !== uid;
  const data = state.uid === uid ? state.data : null;
  const error = state.uid === uid ? state.error : false;
  const uiError = state.uid === uid ? state.uiError : null;

  useEffect(() => {
    if (!user) return;
    const currentUid = user.uid;
    let cancelled = false;
    const controller = new AbortController();

    const fetchReadiness = async () => {
      try {
        // Check if we have cached data for today
        const cachedStr = klarStorage.getItem("klar_readiness_cache");
        if (cachedStr) {
          try {
            const cached: unknown = JSON.parse(cachedStr);
            const today = new Date().toDateString();
            if (
              cached &&
              typeof cached === "object" &&
              (cached as Record<string, unknown>).date === today &&
              (cached as Record<string, unknown>).data &&
              typeof ((cached as Record<string, unknown>).data as Record<string, unknown>).wisdom === "string"
            ) {
              if (!cancelled) {
                setState({
                  uid: currentUid,
                  data: (cached as { data: ReadinessData }).data,
                  error: false,
                  uiError: null,
                });
              }
              return;
            }
          } catch {
            // Corrupted cache entry — ignore and fetch fresh readiness
          }
        }

        // Get context from local storage (if available)
        const savedGoals = klarStorage.getItem("klar_onboarding");
        let goalsStr = "Authentische Verbindungen finden";
        if (savedGoals) {
          try {
            const goalsObj: unknown = JSON.parse(savedGoals);
            if (goalsObj && typeof goalsObj === "object" && Array.isArray((goalsObj as Record<string, unknown>).intentions)) {
              const intentions = ((goalsObj as Record<string, unknown>).intentions as unknown[])
                .filter((item): item is string => typeof item === "string");
              if (intentions.length > 0) goalsStr = intentions.join(', ');
            }
          } catch (e) { console.warn(e); }
        }

        // Analyze recent activity from local storage
        let recentActivity = "Noch keine Dates eingetragen.";
        const reflectionsStr = klarStorage.getItem("klar_date_reflections");
        if (reflectionsStr) {
          try {
            const reflections: unknown = JSON.parse(reflectionsStr);
            if (Array.isArray(reflections) && reflections.length > 0) {
              const latest = reflections[0] as Record<string, unknown>;
              if (latest && typeof latest === "object") {
                recentActivity = `Zuletzt am ${String(latest.date || '')} ein Date reflektiert. Stimmung: ${String(latest.positive || 'Ok')}.`;
              }
            }
          } catch (e) { console.warn(e); }
        }

        const token = await user.getIdToken();
        if (cancelled) return;
        const res = await fetch("/api/dating-readiness", {
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          method: "POST",
          body: JSON.stringify({ goals: goalsStr, recentActivity }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text();
          if (cancelled) return;
          if (res.status === 401 && text.includes("einwilligung_fehlt")) {
            setState({
              uid: currentUid,
              data: null,
              error: true,
              uiError: "Für diese Funktion fehlt deine Einwilligung zur KI-Auswertung. Du kannst sie in den Einstellungen erteilen.",
            });
            return;
          }
          console.error("API Error:", res.status, text);
          throw new Error("API failed");
        }

        const text = await res.text();
        if (cancelled) return;
        const result: unknown = text ? JSON.parse(text) : {};
        if (
          !result ||
          typeof result !== "object" ||
          typeof (result as Record<string, unknown>).wisdom !== "string"
        ) {
          throw new Error("Invalid readiness payload");
        }
        const validData: ReadinessData = {
          wisdom: (result as Record<string, unknown>).wisdom as string,
          actionableAdvice: typeof (result as Record<string, unknown>).actionableAdvice === "string"
            ? ((result as Record<string, unknown>).actionableAdvice as string)
            : "",
        };
        setState({ uid: currentUid, data: validData, error: false, uiError: null });

        // Cache it for today
        klarStorage.setItem("klar_readiness_cache", JSON.stringify({
          date: new Date().toDateString(),
          data: validData
        }));
      } catch (err) {
        if (!cancelled) {
          melde("DatingReadinessWidget", err);
          setState({ uid: currentUid, data: null, error: true, uiError: null });
        }
      }
    };

    void fetchReadiness();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user]);

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full flex flex-col relative z-10 overflow-hidden">
      {uiError && <div role="alert" className="p-3 mb-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="absolute top-0 right-0 p-4 opacity-10">
        <Brain size={64} />
      </div>

      <div className="flex items-start justify-between w-full mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <Sparkles size={20} className="text-amber-500" />
            Dating Readiness
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Deine tägliche Dating-Weisheit
          </p>
        </div>
      </div>

      <div className="flex-1 flex flex-col justify-center min-h-[140px]">
        <AnimatePresence mode="wait">
          {isLoading ? (
            <motion.div
              key="loading"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center justify-center py-6 text-stone-400"
            >
              <Loader2 size={24} className="animate-spin text-amber-500 mb-3" aria-hidden="true" />
              <p className="text-xs font-medium">Analysiere dein Profil...</p>
            </motion.div>
          ) : error || !data ? (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center py-6"
            >
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Die Sterne stehen gerade ungünstig. Versuche es später noch einmal!
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="content"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ delay: 0.1 }}
              className="space-y-4"
            >
              <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/20 rounded-xl p-4 relative">
                <div className="text-sm font-medium text-stone-800 dark:text-stone-200 italic leading-relaxed">
                  "{data.wisdom}"
                </div>
              </div>

              {data.actionableAdvice && (
                <div>
                  <h4 className="text-[10px] font-bold text-stone-400 uppercase tracking-wider mb-1.5">Action Step</h4>
                  <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
                    {data.actionableAdvice}
                  </p>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
