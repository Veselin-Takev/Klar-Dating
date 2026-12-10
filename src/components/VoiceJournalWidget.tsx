import { useState, useRef, useEffect } from "react";
import { Mic, Square, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { askAICoach } from "../lib/api";
import { melde } from "../lib/fehler";

type SpeechRecognitionEventLike = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend?: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export function VoiceJournalWidget({ onSave }: { onSave: (text: string, analysis: string) => void }) {
  const [uiError, setUiError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop errors if recognition already ended
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const startRecording = () => {
    setUiError(null);
    try {
      const SpeechRecognition = (window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }).SpeechRecognition
        || (window as Window & { webkitSpeechRecognition?: SpeechRecognitionConstructor }).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setUiError("Spracherkennung wird von deinem Browser nicht unterstützt.");
        return;
      }

      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop errors if recognition already ended
        }
      }

      const recognition = new SpeechRecognition();
      recognition.lang = 'de-DE';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (!mountedRef.current) return;
        let currentTranscript = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i]?.[0];
          if (result && typeof result.transcript === 'string') currentTranscript += result.transcript;
        }
        setTranscript(currentTranscript);
      };

      recognition.onerror = () => {
        if (mountedRef.current) setIsRecording(false);
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        if (mountedRef.current) setIsRecording(false);
      };

      recognition.start();
      recognitionRef.current = recognition;
      setIsRecording(true);
      setTranscript("");
    } catch (e) {
      melde("VoiceJournalWidget", e);
      setIsRecording(false);
      setUiError("Spracherkennung konnte nicht gestartet werden.");
    }
  };

  const stopRecording = async () => {
    if (isProcessing) return;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if recognition already ended
      }
      recognitionRef.current = null;
    }
    setIsRecording(false);

    const captured = transcript.trim();
    if (captured.length <= 10) {
      if (captured.length > 0) {
        setUiError("Die Sprachnotiz war zu kurz zum Auswerten. Bitte sprich ein paar Worte mehr.");
      }
      return;
    }

    setIsProcessing(true);
    try {
      const analysis = await askAICoach(`Fasse diese Gedanken nach einem Date als kurzes Journal-Learning zusammen (max 2 Sätze): "${captured}"`);
      if (!mountedRef.current) return;
      onSave(captured, analysis.trim());
      setTranscript("");
    } catch (e) {
      console.warn(e);
      if (mountedRef.current) setUiError("Fehler beim Laden/Verarbeiten der Daten.");
    } finally {
      if (mountedRef.current) setIsProcessing(false);
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
      {uiError && <div role="alert" className="p-3 mb-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <h3 className="text-lg font-medium mb-2 text-stone-900 dark:text-stone-100 flex items-center gap-2">
        <Mic className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
        Sprachnotiz zum Date
      </h3>
      <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
        Erzähle einfach frei heraus, wie dein letztes Date war. KI fasst deine Gedanken für das Tagebuch zusammen.
      </p>

      <AnimatePresence>
        {isRecording && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-4 p-3 bg-stone-50 dark:bg-stone-800/50 rounded-xl border border-stone-100 dark:border-stone-700 text-sm text-stone-700 dark:text-stone-300 italic min-h-[60px]"
          >
            {transcript || "Ich höre zu..."}
          </motion.div>
        )}
      </AnimatePresence>

      {isProcessing ? (
        <div role="status" className="w-full py-3 bg-stone-100 dark:bg-stone-700 text-stone-500 dark:text-stone-300 rounded-xl text-sm font-medium flex items-center justify-center gap-2">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" /> KI verarbeitet Notiz...
        </div>
      ) : isRecording ? (
        <button
          type="button"
          onClick={stopRecording}
          className="w-full py-3 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-sm font-medium transition-colors flex items-center justify-center gap-2 shadow-sm shadow-rose-500/20"
        >
          <Square size={16} className="fill-current" aria-hidden="true" /> Aufnahme stoppen & speichern
        </button>
      ) : (
        <button
          type="button"
          onClick={startRecording}
          className="w-full py-3 bg-stone-100 dark:bg-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-200 dark:hover:bg-stone-600 rounded-xl text-sm font-medium transition-colors flex items-center justify-center gap-2"
        >
          <Mic size={18} aria-hidden="true" /> Sprachnotiz starten
        </button>
      )}
    </div>
  );
}
