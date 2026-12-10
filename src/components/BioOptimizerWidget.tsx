import { useState, useEffect, useMemo, useRef } from "react";
import { Sparkles, Wand2, Copy, CheckCircle2 } from "lucide-react";
import { askAICoach } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { getUserStorageItem } from "../lib/userScopedStorage";
import { motion } from "motion/react";
import { Antworttext } from "./Antworttext";

export function BioOptimizerWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [bioDraft, setBioDraft] = useState<{ uid: string | null; value: string } | null>(null);
  const storedBio = useMemo(() => {
    if (authLoading || !activeUid) return "";
    return getUserStorageItem('klar_user_bio') || "";
  }, [activeUid, authLoading]);
  const currentBio = bioDraft && bioDraft.uid === activeUid ? bioDraft.value : storedBio;
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleAnalyze = async () => {
    if (!currentBio.trim() || isAnalyzing) return;
    setIsAnalyzing(true);
    setFeedback(null);
    setCopied(false);
    setCopyError(null);
    try {
      const prompt = `Du bist ein Dating-Coach für authentisches Auftreten. Analysiere die folgende Dating-App-Bio und mache konkrete Vorschläge zur Verbesserung. Die Bio soll authentisch, sympathisch und nicht generisch wirken. Mache am Ende 2-3 konkrete Vorschläge für eine neue Bio.

Aktuelle Bio: "${currentBio}"`;

      const response = await askAICoach(prompt);
      if (mountedRef.current) setFeedback(response);
    } catch {
      if (mountedRef.current) setFeedback("Es gab einen Fehler bei der Analyse. Bitte versuche es später noch einmal.");
    } finally {
      if (mountedRef.current) setIsAnalyzing(false);
    }
  };

  const copyToClipboard = () => {
    if (!feedback) return;
    if (!navigator.clipboard?.writeText) {
      setCopyError("Kopieren wird in diesem Browser nicht unterstützt.");
      return;
    }
    void navigator.clipboard.writeText(feedback).then(() => {
      if (!mountedRef.current) return;
      setCopyError(null);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }).catch(() => {
      if (mountedRef.current) {
        setCopyError("Feedback konnte nicht in die Zwischenablage kopiert werden.");
      }
    });
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
        <h3 className="text-lg font-medium mb-1 text-stone-900 dark:text-stone-100 flex items-center gap-2">
          <Wand2 className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
          Profil-Bio Optimierung
        </h3>
        <p className="text-sm text-stone-500 dark:text-stone-400 mb-6">
          Lass deine Bio von der KI auf Authentizität und Attraktivität prüfen und dir konkrete Vorschläge machen.
        </p>

        <div className="space-y-4">
          <div>
            <label htmlFor="bio-optimizer-textarea" className="block text-xs font-semibold text-stone-700 dark:text-stone-300 uppercase tracking-wider mb-2">
              Deine aktuelle Bio
            </label>
            <textarea
              id="bio-optimizer-textarea"
              value={currentBio}
              onChange={(e) => setBioDraft({ uid: activeUid, value: e.target.value })}
              placeholder="Füge hier deinen Profiltext ein..."
              className="w-full bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 border border-stone-200 dark:border-stone-700 rounded-xl p-4 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 min-h-[120px] resize-none"
            />
          </div>

          <button
            type="button"
            onClick={() => void handleAnalyze()}
            disabled={!currentBio.trim() || isAnalyzing}
            className="w-full py-3 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {isAnalyzing ? (
              <>
                <Sparkles size={16} aria-hidden="true" />
                Analysiere Profil...
              </>
            ) : (
              <>
                <Wand2 size={16} aria-hidden="true" />
                Bio optimieren
              </>
            )}
          </button>
        </div>
      </div>

      {feedback && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-brand/5 dark:bg-brand-light/5 border border-brand/20 dark:border-brand-light/20 rounded-2xl p-5 shadow-sm relative"
        >
          <div className="flex items-center justify-between mb-4">
            <h4 className="font-semibold text-brand dark:text-brand-light flex items-center gap-2">
              <Sparkles size={18} aria-hidden="true" />
              Coach Feedback
            </h4>
            <button
              type="button"
              onClick={copyToClipboard}
              aria-label="Feedback kopieren"
              className="text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-200 transition-colors"
              title="Feedback kopieren"
            >
              {copied ? <CheckCircle2 size={18} className="text-emerald-500" aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            </button>
          </div>
          {copyError && (
            <p role="alert" className="mb-3 text-xs text-red-600 dark:text-red-400">
              {copyError}
            </p>
          )}
          <Antworttext
            text={feedback}
            className="prose prose-sm dark:prose-invert max-w-none text-stone-700 dark:text-stone-300"
          />
        </motion.div>
      )}
    </div>
  );
}
