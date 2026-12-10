import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useRef } from "react";
import { Smile, Sparkles, X, Send } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";

const FALLBACK_FEELING_QUESTION = "Wie fühlst du dich heute auf deiner Dating-Reise?";

export function TodayFeelingTrackerWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [question, setQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [completed, setCompleted] = useState(false);
  const mountedRef = useRef(true);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
      if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const openTracker = async () => {
    setIsOpen(true);
    if (!question && !completed && !isLoading) {
      setIsLoading(true);
      try {
        const res = await authFetch("/api/feeling-question", { method: "POST" });
        if (!mountedRef.current) return;
        if (res.ok) {
          const text = await res.text();
          const data: unknown = text ? JSON.parse(text) : {};
          const q =
            data && typeof data === "object" && !Array.isArray(data) && typeof (data as Record<string, unknown>).question === "string"
              ? ((data as Record<string, unknown>).question as string).trim()
              : "";
          setQuestion(q || FALLBACK_FEELING_QUESTION);
        } else {
          setQuestion(FALLBACK_FEELING_QUESTION);
        }
      } catch {
        if (mountedRef.current) setQuestion(FALLBACK_FEELING_QUESTION);
      } finally {
        if (mountedRef.current) setIsLoading(false);
      }
    }
  };

  const submitAnswer = () => {
    if (!answer.trim()) return;

    // Save to journal or history
    if (!authLoading && activeUid) {
      try {
        const raw = klarStorage.getItem('klar_feelings_log');
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        const saved = Array.isArray(parsed) ? parsed : [];
        saved.push({ date: new Date().toISOString(), question: question || FALLBACK_FEELING_QUESTION, answer: answer.trim() });
        klarStorage.setItem('klar_feelings_log', JSON.stringify(saved));
      } catch (e) { console.warn(e); }
    }

    setCompleted(true);
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      setIsOpen(false);
      resetTimerRef.current = setTimeout(() => {
        if (!mountedRef.current) return;
        setQuestion(null);
        setAnswer("");
        setCompleted(false);
        resetTimerRef.current = null;
      }, 500);
      closeTimerRef.current = null;
    }, 2000);
  };

  return (
    <>
      <button
        type="button"
        onClick={openTracker}
        className="w-full bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm cursor-pointer hover:shadow-md transition-shadow group h-full flex flex-col justify-center"
      >
        <div className="flex flex-col items-center text-center gap-3 w-full">
          <div className="bg-orange-100 dark:bg-orange-900/30 text-orange-500 p-3 rounded-2xl transition-transform">
            <Smile size={28} />
          </div>
          <div>
            <h3 className="font-semibold text-stone-900 dark:text-stone-100">Heute-Gefühl</h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">Wie geht's dir beim Daten?</p>
          </div>
        </div>
      </button>

      <AnimatePresence>
        {isOpen && (
          <div key="today-feeling-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Kurzer Check-in">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/60"
              aria-hidden="true"
              onClick={() => setIsOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-md bg-white dark:bg-stone-800 rounded-3xl shadow-md overflow-hidden p-6"
            >
              <div className="flex justify-between items-center mb-6">
                <h3 className="font-bold text-lg text-stone-900 dark:text-stone-100 flex items-center gap-2">
                  <Smile className="text-orange-500" size={20} />
                  Kurzer Check-in
                </h3>
                <button
                  type="button"
                  aria-label="Eingabe schließen"
                  onClick={() => setIsOpen(false)}
                  className="p-2 text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 rounded-full hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="min-h-[150px] flex flex-col justify-center">
                {isLoading ? (
                  <div className="flex flex-col items-center justify-center py-6 text-stone-500">
                    <Sparkles className=" mb-3 text-orange-500" size={32} />
                    <p className="text-sm font-medium ">KI-Coach formuliert eine Frage...</p>
                  </div>
                ) : completed ? (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="text-center py-8"
                  >
                    <div className="w-16 h-16 bg-emerald-100 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-4">
                      <Smile size={32} />
                    </div>
                    <h4 className="font-bold text-xl text-stone-900 dark:text-stone-100 mb-2">Danke fürs Teilen!</h4>
                    <p className="text-stone-500 text-sm">Deine Reflektion wurde im Tagebuch gespeichert.</p>
                  </motion.div>
                ) : (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                  >
                    <div className="bg-orange-50 dark:bg-orange-900/10 p-5 rounded-2xl border border-orange-100 dark:border-orange-800/30 mb-6">
                      <p className="font-medium text-stone-800 dark:text-stone-200 leading-relaxed text-center">
                        "{question}"
                      </p>
                    </div>
                    <div className="relative">
                      <textarea
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder="Deine Gedanken dazu..."
                        className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 pr-12 min-h-[100px] resize-none focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                      />
                      <button
                        type="button"
                        aria-label="Antwort speichern"
                        onClick={submitAnswer}
                        disabled={!answer.trim()}
                        className="absolute bottom-3 right-3 p-2 bg-orange-500 hover:bg-orange-600 disabled:bg-stone-300 dark:disabled:bg-stone-700 text-white rounded-xl transition-colors"
                      >
                        <Send size={18} />
                      </button>
                    </div>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
