import { klarStorage } from '../lib/userScopedStorage';
import { useEffect, useMemo, useRef, useState } from "react";
import { BookHeart, Sparkles, Send, Star, } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { askAICoach, fetchReflectionQuestions } from "../lib/api";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";
import { melde } from "../lib/fehler";
import { Antworttext } from "./Antworttext";
import { DATE_REFLECTIONS_UPDATED_EVENT, parseDateReflections, type DateReflectionRecord } from "../lib/storageParsers";

type Reflection = DateReflectionRecord;

function readStoredReflections(): Reflection[] {
  return parseDateReflections(klarStorage.getItem("klar_date_reflections"));
}

function createSafeId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `refl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function DateReflectionJournalWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [uiError, setUiError] = useState<string | null>(null);
  const [storageTick, setStorageTick] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const handleStorage = () => setStorageTick(prev => prev + 1);
    window.addEventListener("storage", handleStorage);
    window.addEventListener(DATE_REFLECTIONS_UPDATED_EVENT, handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DATE_REFLECTIONS_UPDATED_EVENT, handleStorage);
    };
  }, [activeUid, authLoading]);

  const reflections = useMemo(() => {
    if (authLoading || !activeUid) return [] as Reflection[];
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return readStoredReflections();
  }, [activeUid, authLoading, storageTick]);
  const [isAdding, setIsAdding] = useState(false);
  const [step, setStep] = useState(1);

  const [matchName, setMatchName] = useState("");
  const [rating, setRating] = useState(0);
  const [positive, setPositive] = useState("");
  const [negative, setNegative] = useState("");
  const [valuesMatched, setValuesMatched] = useState("");
  const [expectationsMet, setExpectationsMet] = useState("");
  const [learned, setLearned] = useState("");
  const [aiQuestions, setAiQuestions] = useState<string[]>([]);
  const [aiAnswers, setAiAnswers] = useState<string[]>(['', '', '']);

  const [isLoading, setIsLoading] = useState(false);

  const saveReflection = (newReflection: Reflection) => {
    if (authLoading || !activeUid) return;
    const next = [newReflection, ...reflections].slice(0, 10);
    klarStorage.setItem("klar_date_reflections", JSON.stringify(next));
    setStorageTick(prev => prev + 1);
    window.dispatchEvent(new Event(DATE_REFLECTIONS_UPDATED_EVENT));
    void authFetch('/api/activation', { method: 'POST', body: JSON.stringify({ eventName: 'date_reflected' }) }).catch(() => {});

    // Check if we also want to push rating to klar_date_history
    if (rating > 0 && matchName.trim()) {
      try {
        const historySaved = klarStorage.getItem("klar_date_history");
        const parsedHistory: unknown = historySaved ? JSON.parse(historySaved) : [];
        const history = Array.isArray(parsedHistory) ? parsedHistory : [];
        // Add minimal entry
        history.push({
          id: `${createSafeId()}_hist`,
          title: "Date Reflexion",
          date: new Date().toLocaleDateString('de-DE'),
          matchName: matchName.trim(),
          rating: rating,
          note: learned
        });
        klarStorage.setItem("klar_date_history", JSON.stringify(history));
        window.dispatchEvent(new Event("klar_interaction_updated"));
      } catch (e) { console.warn(e); setUiError("Fehler beim Laden/Verarbeiten der Daten."); }
    }
  };

  const resetForm = () => {
    setMatchName("");
    setRating(0);
    setPositive("");
    setNegative("");
    setValuesMatched("");
    setExpectationsMet("");
    setLearned("");
    setAiQuestions([]);
    setAiAnswers(['', '', '']);
    setStep(1);
    setIsAdding(false);
  };

  const handleSubmit = async () => {
    if (isLoading) return;
    if (aiQuestions.length === 0 && !positive.trim() && !negative.trim() && !learned.trim()) return;

    setIsLoading(true);
    const fallbackInsight = "Deine Antworten deuten darauf hin, dass bestimmte Werte für dich nicht verhandelbar sind. Nutze diese Erkenntnis, um zukünftige Verbindungen noch gezielter auszuwählen.";

    try {
      const positiveContent = aiQuestions.length > 0 ? (aiAnswers[0] || positive) : positive;
      const negativeContent = aiQuestions.length > 0 ? (aiAnswers[1] || negative) : negative;
      const learnedContent = aiQuestions.length > 0 ? (aiAnswers[2] || learned) : learned;

      const prompt = `Analysiere die emotionale Grundstimmung dieses Date-Journals:
Verbindung: "${matchName}"
Bewertung: ${rating}/5
Reflexion 1: "${positiveContent}"
Reflexion 2: "${negativeContent}"
Reflexion 3: "${learnedContent}"

Gib deine Antwort als reines JSON-Objekt zurück mit genau dieser Struktur:
{
  "emotionalTone": "Ein kurzes Wort oder Emoji, das die emotionale Grundstimmung des Textes beschreibt (z.B. Hoffnungsvoll ✨, Frustriert 🌧️, Ausgeglichen 🌿)",
  "insight": "Ein kurzer, einfühlsamer Coaching-Hinweis (2-3 Sätze), der den emotionalen Ton aufgreift und dem Nutzer hilft, die Erfahrung konstruktiv einzuordnen."
}`;

      const response = await askAICoach(prompt);
      if (!mountedRef.current) return;

      let parsedTone = "";
      let parsedInsight = fallbackInsight;

      const unfenced = response.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(unfenced);
        } catch {
          const start = unfenced.indexOf("{");
          const end = unfenced.lastIndexOf("}");
          if (start !== -1 && end > start) {
            parsed = JSON.parse(unfenced.slice(start, end + 1));
          } else {
            throw new Error("No JSON object found");
          }
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const data = parsed as Record<string, unknown>;
          if (typeof data.emotionalTone === 'string' && data.emotionalTone.trim()) parsedTone = data.emotionalTone.trim();
          if (typeof data.insight === 'string' && data.insight.trim()) parsedInsight = data.insight.trim();
        }
      } catch {
        if (unfenced && !unfenced.startsWith("{") && !unfenced.startsWith("[")) {
          parsedInsight = unfenced;
        }
      }

      const newReflection: Reflection = {
        id: createSafeId(),
        date: new Date().toLocaleDateString('de-DE'),
        matchName: matchName.trim(),
        rating,
        positive: positiveContent,
        negative: negativeContent,
        valuesMatched: aiQuestions.length > 0 ? (aiAnswers[2] || valuesMatched) : valuesMatched,
        expectationsMet,
        learned,
        insight: parsedInsight,
        emotionalTone: parsedTone
      };

      saveReflection(newReflection);
      resetForm();
    } catch (e) {
      console.warn("Failed to analyze reflection", e);
      if (!mountedRef.current) return;
      // Fallback
      const newReflection: Reflection = {
        id: createSafeId(),
        date: new Date().toLocaleDateString('de-DE'),
        matchName: matchName.trim(),
        rating,
        positive: aiQuestions.length > 0 ? (aiAnswers[0] || positive) : positive,
        negative: aiQuestions.length > 0 ? (aiAnswers[1] || negative) : negative,
        valuesMatched: aiQuestions.length > 0 ? (aiAnswers[2] || valuesMatched) : valuesMatched,
        expectationsMet,
        learned,
        insight: fallbackInsight
      };
      saveReflection(newReflection);
      resetForm();
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  };

  const handleProceedToQuestions = async () => {
    setStep(2);
    if (aiQuestions.length === 0) {
      setIsLoading(true);
      try {
        const questions = await fetchReflectionQuestions(rating, matchName);
        if (!mountedRef.current) return;
        const normalized = Array.isArray(questions) ? questions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(0, 3) : [];
        setAiQuestions(normalized.length > 0 ? normalized : [
          "Was lief an diesem Date besonders gut?",
          "Wurden deine Kernwerte in Gesprächen oder Taten widergespiegelt?",
          "Was nimmst du für künftige Dates mit?"
        ]);
      } catch (e) {
        melde("DateReflectionJournalWidget", e);
        if (!mountedRef.current) return;
        setAiQuestions([
          "Was lief an diesem Date besonders gut?",
          "Wurden deine Kernwerte in Gesprächen oder Taten widergespiegelt?",
          "Was nimmst du für künftige Dates mit?"
        ]);
      } finally {
        if (mountedRef.current) setIsLoading(false);
      }
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full flex flex-col relative z-10">
      {uiError && <div role="alert" className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <BookHeart size={20} className="text-brand dark:text-brand-light" />
            Deep-Reflection Journal
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Muster in Präferenzen erkennen
          </p>
        </div>
        {!isAdding && (
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="text-xs font-medium text-white bg-brand dark:bg-brand-light dark:text-stone-900 px-4 py-2 rounded-full hover:opacity-90 transition-opacity shadow-sm"
          >
            + Neues Date reflektieren
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto pr-1 -mr-1">
        <AnimatePresence mode="wait">
          {isAdding ? (
            <motion.div
              key="adding"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-3 h-full"
            >
              {step === 1 && (
                <div className="space-y-4 py-2">
                  <div>
                    <label htmlFor="reflection-match-name" className="text-xs font-medium text-stone-700 dark:text-stone-300 mb-1 block">Mit wem war das Date?</label>
                    <input
                      id="reflection-match-name"
                      type="text"
                      value={matchName}
                      onChange={(e) => setMatchName(e.target.value)}
                      placeholder="Name der Verbindung"
                      className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                    />
                  </div>
                  <fieldset>
                    <legend className="text-xs font-medium text-stone-700 dark:text-stone-300 mb-2 block">Wie würdest du es insgesamt bewerten?</legend>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          aria-label={`${star} von 5 Sternen`}
                          onClick={() => setRating(star)}
                          className={`p-2 rounded-full transition-colors ${rating >= star ? 'text-amber-400 bg-amber-50 dark:bg-amber-900/20' : 'text-stone-300 dark:text-stone-600 bg-stone-50 dark:bg-stone-800'}`}
                        >
                          <Star size={24} className={rating >= star ? "fill-amber-400" : ""} />
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex gap-2 justify-end mt-4">
                    <button type="button" onClick={resetForm} className="px-4 py-2 text-xs font-medium text-stone-500 hover:text-stone-700">Abbrechen</button>
                    <button type="button" onClick={() => void handleProceedToQuestions()} disabled={!matchName.trim() || rating === 0} className="px-4 py-2 text-xs font-medium bg-stone-200 dark:bg-stone-700 text-stone-900 dark:text-stone-100 rounded-xl disabled:opacity-50">Weiter</button>
                  </div>
                </div>
              )}


              {step === 2 && (
                <div className="space-y-4 py-2">
                  {isLoading ? (
                    <div className="flex flex-col items-center justify-center py-8 text-stone-500">
                      <Sparkles className=" mb-3 text-brand" size={24} />
                      <p className="text-xs font-medium  text-center px-4">
                        Analysiere Date-Kontext und generiere tiefe Reflexionsfragen...
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {aiQuestions.map((question, idx) => (
                        <div key={idx} className="space-y-1.5">
                          <label htmlFor={`reflection-question-${idx}`} className="text-xs font-medium text-stone-700 dark:text-stone-300 leading-snug">
                            {question}
                          </label>
                          <textarea
                            id={`reflection-question-${idx}`}
                            value={aiAnswers[idx]}
                            onChange={(e) => {
                              const newAnswers = [...aiAnswers];
                              newAnswers[idx] = e.target.value;
                              setAiAnswers(newAnswers);
                            }}
                            placeholder="Deine Gedanken..."
                            className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-sm focus:outline-none min-h-[60px]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2 justify-between mt-4">
                    <button type="button" onClick={() => setStep(1)} className="px-4 py-2 text-xs font-medium text-stone-500 hover:text-stone-700">Zurück</button>
                    {!isLoading && (
                      <button
                        type="button"
                        onClick={() => void handleSubmit()}
                        disabled={isLoading || aiQuestions.length === 0 || aiQuestions.some((_, idx) => !(aiAnswers[idx] || '').trim())}
                        className="px-4 py-2 text-xs font-medium bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {isLoading ? <Sparkles size={14} className="" /> : <Send size={14} />}
                        Speichern
                      </button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          ) : reflections.length > 0 ? (
            <motion.div
              key="list"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-4 pb-4"
            >
              {reflections.map((ref) => (
                <div key={ref.id} className="p-4 rounded-2xl border border-stone-100 dark:border-stone-700 bg-stone-50/50 dark:bg-stone-800/20 flex flex-col gap-3">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">{ref.matchName || "Date"}</span>
                      {typeof ref.rating === 'number' && ref.rating > 0 && (
                        <div className="flex items-center gap-0.5 bg-white dark:bg-stone-800 px-1.5 py-0.5 rounded-md border border-stone-100 dark:border-stone-700">
                          <Star size={10} className="fill-amber-400 text-amber-400" />
                          <span className="text-[10px] font-medium text-stone-700 dark:text-stone-300">{ref.rating}</span>
                        </div>
                      )}
                      {ref.emotionalTone && (
                        <span className="text-[10px] bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light px-2 py-0.5 rounded-md font-medium">
                          {ref.emotionalTone}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400">{ref.date}</span>
                  </div>

                  <div className="space-y-3 mt-1">
                    {ref.positive && (
                      <div className="flex items-start gap-2">
                        <Sparkles size={14} className="text-brand shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <span className="text-[10px] font-bold text-stone-500 block mb-0.5">Reflexion 1</span>
                          <p className="text-xs text-stone-700 dark:text-stone-300 leading-snug">{ref.positive}</p>
                        </div>
                      </div>
                    )}
                    {ref.negative && (
                      <div className="flex items-start gap-2">
                        <Sparkles size={14} className="text-brand shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <span className="text-[10px] font-bold text-stone-500 block mb-0.5">Reflexion 2</span>
                          <p className="text-xs text-stone-700 dark:text-stone-300 leading-snug">{ref.negative}</p>
                        </div>
                      </div>
                    )}
                    {ref.valuesMatched && (
                      <div className="flex items-start gap-2">
                        <Sparkles size={14} className="text-brand shrink-0 mt-0.5" />
                        <div className="flex-1">
                          <span className="text-[10px] font-bold text-stone-500 block mb-0.5">Reflexion 3</span>
                          <p className="text-xs text-stone-700 dark:text-stone-300 leading-snug">{ref.valuesMatched}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {ref.insight && (
                    <div className="flex gap-2 items-start bg-brand/5 dark:bg-brand-light/10 p-3 rounded-xl mt-2 border border-brand/10 dark:border-brand-light/20 relative overflow-hidden">
                      <div className="absolute top-0 right-0 p-2 opacity-10">
                        <Sparkles size={40} />
                      </div>
                      <Sparkles size={16} className="text-brand dark:text-brand-light shrink-0 mt-0.5 relative z-10" />
                      <div className="relative z-10">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-brand/70 dark:text-brand-light/70 mb-1">KI-Musteranalyse</p>
                        <Antworttext text={ref.insight} className="text-xs text-stone-800 dark:text-stone-200 font-medium leading-relaxed" />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </motion.div>
          ) : (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex flex-col items-center justify-center h-full text-center py-8"
            >
              <div className="w-16 h-16 bg-stone-100 dark:bg-stone-800 rounded-full flex items-center justify-center mb-4 text-stone-300 dark:text-stone-600">
                <BookHeart size={28} />
              </div>
              <p className="text-sm font-medium text-stone-900 dark:text-stone-100 mb-1">Noch keine Journal-Einträge</p>
              <p className="text-xs text-stone-500 dark:text-stone-400 px-6">
                Reflektiere deine Dates tiefergehend, um verborgene Muster in deinen Werten und Erwartungen zu entdecken.
              </p>
              <button
                type="button"
                onClick={() => setIsAdding(true)}
                className="mt-6 text-sm font-medium text-brand dark:text-brand-light bg-brand/10 dark:bg-brand-light/10 px-5 py-2.5 rounded-xl hover:bg-brand/20 transition-colors"
              >
                Ersten Eintrag starten
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
