import { useState, useRef, useMemo, useEffect } from "react";
import { History, TrendingUp, Heart, Download, Image as ImageIcon, FileText, Plus, X, CalendarDays, CheckCircle, Sparkles, Target, Mic, FileSpreadsheet, Loader2 } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { motion, AnimatePresence } from "motion/react";
// 12.08.2026: `html2canvas` -> `html2canvas-pro`. Der urspruengliche
// Paketstand versteht die Farbfunktion `oklch()` nicht, die Tailwind v4
// durchgehend verwendet — jeder PDF-Export brach mit „Attempting to
// parse an unsupported color function oklch" ab. Der Fork kann sie.
import html2canvas from "html2canvas-pro";
import jsPDF from "jspdf";
import { NotificationService } from "../services/notificationService";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";
import { klarStorage } from "../lib/userScopedStorage";
import {
  computeWeeklyActivityDots,
  filterTimelineEntries,
  parseTimelineEntries,
  type TimelineDateEntry,
} from "../lib/storageParsers";
import { melde } from "../lib/fehler";

type SpeechRecognitionEventLike = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

const TIMELINE_STORAGE_KEY = 'klar_dating_timeline';

const PREDEFINED_QUESTIONS = [
  "Was habe ich heute über mich selbst gelernt?",
  "Welches Gefühl hat dieses Date hauptsächlich in mir ausgelöst?",
  "Gab es Momente, in denen ich mich verstellt habe?",
  "Was würde ich beim nächsten Mal anders machen?",
  "Hat dieses Date meinen langfristigen Zielen gedient?",
];

function createEntryId(): number {
  return Date.now();
}

function pickReflectionQuestion(currentText: string): string {
  const unseen = PREDEFINED_QUESTIONS.filter((question) => !currentText.includes(question));
  const pool = unseen.length > 0 ? unseen : PREDEFINED_QUESTIONS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function formatTimelineDate(rawDate: string): string | null {
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? `${rawDate}T12:00:00` : rawDate;
  const parsed = new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }).replace('.', '');
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

export function DatingTimelineWidget() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newEntry, setNewEntry] = useState({ date: "", name: "", mood: 70, learning: "", type: "Erstes Date" });
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const [moodFilter, setMoodFilter] = useState<'all' | 'positive' | 'neutral' | 'reflective'>('all');
  const [timeFilter, setTimeFilter] = useState<'all' | '7days' | '1month'>('all');

  const [scopedSummary, setScopedSummary] = useState<{ uid: string; summary: string; trend: string } | null>(null);
  const aiSummary = activeUid && scopedSummary && scopedSummary.uid === activeUid
    ? { summary: scopedSummary.summary, trend: scopedSummary.trend }
    : null;
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);

  const widgetRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const activeUidRef = useRef<string | null>(activeUid);
  const reflectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    activeUidRef.current = activeUid;
  }, [activeUid]);

  useEffect(() => {
    mountedRef.current = true;
    const handleStorage = () => setStorageTick(prev => prev + 1);
    window.addEventListener('storage', handleStorage);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('storage', handleStorage);
      if (reflectionTimerRef.current !== null) clearTimeout(reflectionTimerRef.current);
      if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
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

  const dates = useMemo<TimelineDateEntry[]>(() => {
    if (authLoading || !activeUid) return [];
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return parseTimelineEntries(klarStorage.getItem(TIMELINE_STORAGE_KEY));
  }, [activeUid, authLoading, storageTick]);

  const filteredDates = useMemo(
    () => filterTimelineEntries(dates, moodFilter, timeFilter),
    [dates, moodFilter, timeFilter],
  );

  const weeklyActivityDots = useMemo(() => computeWeeklyActivityDots(dates), [dates]);

  const avgMood = useMemo(() => {
    if (dates.length === 0) return 0;
    return Math.round(dates.reduce((acc, d) => acc + d.mood, 0) / dates.length);
  }, [dates]);

  const goalProgressPct = Math.min(100, Math.round((dates.length / 5) * 100));

  const handleSaveEntry = () => {
    if (authLoading || !activeUid) return;
    const trimmedName = newEntry.name.trim();
    if (!trimmedName || !newEntry.date) return;

    const dateStr = formatTimelineDate(newEntry.date);
    if (!dateStr) return;

    const numericMood = Number(newEntry.mood);
    const clampedMood = Number.isFinite(numericMood) ? Math.min(100, Math.max(0, Math.round(numericMood))) : 70;

    const newDate: TimelineDateEntry = {
      id: createEntryId(),
      isoDate: newEntry.date,
      date: dateStr,
      name: trimmedName,
      mood: clampedMood,
      learning: newEntry.learning,
      type: newEntry.type
    };

    const existing = parseTimelineEntries(klarStorage.getItem(TIMELINE_STORAGE_KEY));
    klarStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify([...existing, newDate]));
    setStorageTick(prev => prev + 1);
    setShowAddForm(false);
    setNewEntry({ date: "", name: "", mood: 70, learning: "", type: "Erstes Date" });

    if (!newDate.learning.trim()) {
      if (reflectionTimerRef.current !== null) clearTimeout(reflectionTimerRef.current);
      reflectionTimerRef.current = setTimeout(() => {
        reflectionTimerRef.current = null;
        if (!mountedRef.current) return;
        NotificationService.promptDateReflection(newDate.name);
      }, 3000);
    }
  };

  const startRecording = () => {
    const SpeechRecognition = (window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor }).SpeechRecognition
      || (window as Window & { webkitSpeechRecognition?: SpeechRecognitionConstructor }).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechError("Spracherkennung wird in diesem Browser nicht unterstützt.");
      return;
    }
    setSpeechError(null);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if recognition already ended
      }
    }
    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = 'de-DE';
    recognition.interimResults = false;

    recognition.onstart = () => {
      if (mountedRef.current) setIsRecording(true);
    };

    recognition.onresult = async (event: SpeechRecognitionEventLike) => {
      const result = event.results[0]?.[0];
      if (!result || typeof result.transcript !== 'string') return;
      const transcript = result.transcript;
      if (!mountedRef.current) return;
      setIsRecording(false);

      setNewEntry(prev => ({ ...prev, learning: "Zusammenfassung wird erstellt..." }));
      try {
        const res = await authFetch("/api/summarize-voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: transcript })
        });
        if (!mountedRef.current) return;
        if (res.ok) {
          const text = await res.text();
          let summary: string | null = null;
          if (text) {
            try {
              const parsed: unknown = JSON.parse(text);
              if (parsed && typeof parsed === "object" && typeof (parsed as Record<string, unknown>).summary === "string") {
                const candidate = ((parsed as Record<string, unknown>).summary as string).trim();
                if (candidate) summary = candidate;
              }
            } catch {
              summary = null;
            }
          }
          if (mountedRef.current) {
            setNewEntry(prev => ({ ...prev, learning: summary ?? transcript }));
          }
        } else {
          setNewEntry(prev => ({ ...prev, learning: transcript }));
        }
      } catch {
        if (mountedRef.current) {
          setNewEntry(prev => ({ ...prev, learning: transcript }));
        }
      }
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

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsRecording(false);
      setSpeechError("Spracherkennung konnte nicht gestartet werden.");
    }
  };

  const handleGenerateQuestion = () => {
    setNewEntry(prev => {
      const q = pickReflectionQuestion(prev.learning);
      return {
        ...prev,
        learning: prev.learning ? prev.learning + "\n\nKI-Frage: " + q : "KI-Frage: " + q
      };
    });
  };

  const generateWeeklySummary = async () => {
    if (isGeneratingSummary || authLoading || !activeUid || dates.length === 0) return;
    const requestUid = activeUid;
    setIsGeneratingSummary(true);
    try {
      const res = await authFetch("/api/timeline-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dates: dates.slice(-5) })
      });
      if (res.ok && mountedRef.current && activeUidRef.current === requestUid) {
        const text = await res.text();
        if (text) {
          const parsed: unknown = JSON.parse(text);
          if (
            parsed &&
            typeof parsed === "object" &&
            typeof (parsed as Record<string, unknown>).summary === "string" &&
            typeof (parsed as Record<string, unknown>).trend === "string"
          ) {
            setScopedSummary({
              uid: requestUid,
              summary: (parsed as Record<string, unknown>).summary as string,
              trend: (parsed as Record<string, unknown>).trend as string,
            });
          }
        }
      }
    } catch (e) {
      melde("DatingTimelineWidget", e);
    } finally {
      if (mountedRef.current) setIsGeneratingSummary(false);
    }
  };

  const handleExport = async (type: 'png' | 'pdf' | 'csv') => {
    if (!widgetRef.current) return;
    setIsExporting(true);
    setShowExportMenu(false);

    if (type === 'csv') {
      const rows = [
        ["Datum", "Name", "Typ", "Stimmung", "Lerneffekt"].map(escapeCsvCell).join(","),
        ...dates.map(d => [d.date, d.name, d.type, d.mood, d.learning || ""].map(escapeCsvCell).join(",")),
      ];
      const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "dating-timeline.csv";
        link.click();
      } finally {
        URL.revokeObjectURL(url);
        if (mountedRef.current) setIsExporting(false);
      }
      return;
    }

    try {
      const canvas = await html2canvas(widgetRef.current, {
        scale: 2,
        backgroundColor: document.documentElement.classList.contains('dark') ? '#1c1917' : '#ffffff',
        onclone: (document) => {
          const el = document.getElementById('timeline-export-container');
          if (el) {
            el.style.height = 'auto';
            el.style.overflow = 'visible';
            const scrollContainer = el.querySelector('.overflow-y-auto') as HTMLElement;
            if (scrollContainer) {
              scrollContainer.style.overflow = 'visible';
            }
          }
        }
      });

      const image = canvas.toDataURL("image/png");

      if (type === 'png') {
        const link = document.createElement("a");
        link.href = image;
        link.download = "dating-timeline.png";
        link.click();
      } else {
        const pdf = new jsPDF("p", "mm", "a4");
        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
        pdf.addImage(image, "PNG", 0, 0, pdfWidth, pdfHeight);
        pdf.save("dating-timeline.pdf");
      }
    } catch (error) {
      console.error("Export failed", error);
    } finally {
      if (mountedRef.current) setIsExporting(false);
    }
  };

  return (
    <div id="timeline-export-container" ref={widgetRef} className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full flex flex-col relative text-stone-900 dark:text-stone-100">

      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-semibold flex items-center gap-2 text-stone-900 dark:text-stone-100">
            <History size={20} className="text-indigo-500" />
            Dating-Verlauf & Klar-Gefühl
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Deine Entwicklung über die letzten Dates
          </p>
        </div>

        <div className="relative flex items-center gap-2" data-html2canvas-ignore="true">
          <button
            type="button"
            aria-label="Neuer Eintrag"
            onClick={() => {
              setShowAddForm(true);
            }}
            disabled={isExporting}
            className="p-2 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-full transition-colors flex items-center gap-1 disabled:opacity-50"
            title="Neuer Eintrag"
          >
            <Plus size={16} aria-hidden="true" />
          </button>

          <div className="relative">
            <button
              type="button"
              aria-label="Exportieren"
              aria-expanded={showExportMenu}
              onClick={() => setShowExportMenu(!showExportMenu)}
              disabled={isExporting}
              className="p-2 bg-stone-50 dark:bg-stone-800 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 rounded-full transition-colors flex items-center gap-1 disabled:opacity-50"
              title="Exportieren"
            >
              <Download size={16} aria-hidden="true" />
            </button>

            <AnimatePresence>
            {showExportMenu && (
              <motion.div
                key="timeline-export-menu"
                initial={{ opacity: 0, y: 5, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 5, scale: 0.95 }}
                className="absolute right-0 top-full mt-2 w-40 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl shadow-lg overflow-hidden z-50"
              >
                <button
                  type="button"
                  onClick={() => handleExport('png')}
                  className="w-full text-left px-4 py-2.5 text-sm text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-700 flex items-center gap-2"
                >
                  <ImageIcon size={16} className="text-stone-500" aria-hidden="true" /> Als Bild (PNG)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  className="w-full text-left px-4 py-2.5 text-sm text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-700 flex items-center gap-2"
                >
                  <FileText size={16} className="text-stone-500" aria-hidden="true" /> Als PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  className="w-full text-left px-4 py-2.5 text-sm text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-700 flex items-center gap-2"
                >
                  <FileSpreadsheet size={16} className="text-stone-500" aria-hidden="true" /> Als CSV
                </button>
              </motion.div>
            )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {speechError && (
        <div role="alert" className="mb-4 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl">
          {speechError}
        </div>
      )}

      {/* Goal Progress and Average Summary */}
      <div className="flex flex-col sm:flex-row gap-3 mb-6 shrink-0">
        <div className="flex-1 bg-stone-50 dark:bg-stone-800/50 p-3 rounded-2xl border border-stone-100 dark:border-stone-700">
          <div className="flex items-center gap-1.5 text-indigo-500 mb-1.5">
            <Target size={14} aria-hidden="true" />
            <span className="text-[10px] font-bold uppercase tracking-wider">Ziel: Langfristige Beziehung</span>
          </div>
          <div className="w-full bg-stone-200 dark:bg-stone-700 rounded-full h-1.5 mb-1.5">
            <div className="bg-indigo-500 h-1.5 rounded-full transition-all" style={{ width: `${goalProgressPct}%` }}></div>
          </div>
          <p className="text-[10px] text-stone-500 dark:text-stone-400">
            {dates.length === 0
              ? 'Noch keine Einträge — füge dein erstes Date über + hinzu.'
              : `Basierend auf deinen ${dates.length} dokumentierten ${dates.length === 1 ? 'Date' : 'Dates'}.`}
          </p>
        </div>

        <div className="bg-stone-50 dark:bg-stone-800/50 p-3 rounded-2xl border border-stone-100 dark:border-stone-700 min-w-[120px]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 block mb-1">Ø Stimmung (30d)</span>
          <div className="flex items-end gap-1">
            <span className="text-2xl font-bold text-stone-800 dark:text-stone-100 leading-none">{dates.length > 0 ? `${avgMood}%` : '—'}</span>
            {dates.length > 0 && <TrendingUp size={14} aria-hidden="true" className={avgMood > 70 ? "text-emerald-500 mb-0.5" : "text-amber-500 mb-0.5"} />}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2 mb-4 shrink-0">
        <div className="flex items-center gap-1 bg-stone-100 dark:bg-stone-800 p-1 rounded-xl">
          {(['all', 'positive', 'neutral', 'reflective'] as const).map(f => (
            <button
              type="button"
              key={f}
              onClick={() => {
                setMoodFilter(f);
              }}
              className={`px-3 py-1.5 text-[10px] font-medium rounded-lg transition-colors ${moodFilter === f ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
            >
              {f === 'all' ? 'Alle' : f === 'positive' ? 'Positiv' : f === 'neutral' ? 'Neutral' : 'Reflektierend'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 bg-stone-100 dark:bg-stone-800 p-1 rounded-xl">
          {(['all', '7days', '1month'] as const).map(f => (
            <button
              type="button"
              key={f}
              onClick={() => {
                setTimeFilter(f);
              }}
              className={`px-3 py-1.5 text-[10px] font-medium rounded-lg transition-colors ${timeFilter === f ? 'bg-white dark:bg-stone-700 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'}`}
            >
              {f === 'all' ? 'Immer' : f === '7days' ? '7 Tage' : '1 Monat'}
            </button>
          ))}
        </div>
      </div>


      {/* Mini Calendar */}
      <div className="mb-4 shrink-0 bg-stone-50 dark:bg-stone-800/50 p-3 rounded-2xl border border-stone-100 dark:border-stone-700">
        <h4 className="text-[10px] font-bold uppercase tracking-wider text-stone-500 mb-2">Aktivitätskalender</h4>
        <div className="flex gap-1 overflow-x-auto hide-scrollbar pb-1">
          {Array.from({length: 14}).map((_, i) => {
            const d = new Date();
            d.setDate(d.getDate() - (13 - i));
            const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }).replace('.', '');
            const hasEntry = dates.some(entry => entry.date === dateStr);
            return (
              <button
                type="button"
                key={i}
                onClick={() => {
                  const el = document.getElementById(`entry-${dateStr}`);
                  if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.add('ring-2', 'ring-indigo-500', 'ring-offset-2', 'dark:ring-offset-stone-900');
                    if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
                    highlightTimerRef.current = setTimeout(() => {
                      highlightTimerRef.current = null;
                      el.classList.remove('ring-2', 'ring-indigo-500', 'ring-offset-2', 'dark:ring-offset-stone-900');
                    }, 1500);
                  }
                }}
                className={`flex-shrink-0 w-8 flex flex-col items-center justify-center py-1.5 rounded-lg transition-all ${hasEntry ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300' : 'text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800'}`}
              >
                <span className="text-[9px] font-medium uppercase mb-0.5">{d.toLocaleDateString('de-DE', { weekday: 'short' })}</span>
                <span className={`text-xs font-bold ${hasEntry ? 'text-indigo-600 dark:text-indigo-400' : ''}`}>{d.getDate()}</span>
                {hasEntry && <span className="w-1 h-1 rounded-full bg-indigo-500 mt-1" />}
              </button>
            )
          })}
        </div>
      </div>
      {/* Chart */}
      <div className="h-32 mb-4 w-full shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={filteredDates} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-stone-200 dark:text-stone-800" />
            <XAxis className="text-stone-500 dark:text-stone-400" dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#8b5cf6' }} />
            <YAxis className="text-stone-500 dark:text-stone-400" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'currentColor' }} domain={[0, 100]} />
            <Tooltip
              contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)', backgroundColor: 'var(--tw-colors-white, #1c1917)' }}
              itemStyle={{ color: '#4f46e5', fontSize: '12px', fontWeight: 600 }}
              labelStyle={{ color: '#6b7280', fontSize: '10px', marginBottom: '4px' }}
            />
            <Line
              type="monotone"
              dataKey="mood"
              name="Klar-Gefühl"
              stroke="#6366f1"
              strokeWidth={3}
              dot={{ r: 4, fill: '#6366f1', strokeWidth: 2, stroke: '#fff' }}
              activeDot={{ r: 6, fill: '#4f46e5', stroke: '#fff', strokeWidth: 2 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Mini Calendar Indicator */}
      <div className="flex items-center justify-between gap-1 mb-6 shrink-0 bg-stone-50 dark:bg-stone-800/50 p-2 rounded-xl">
        {weeklyActivityDots.map((isDateDay, i) => (
          <div key={i} className="flex flex-col items-center gap-1">
            <span className="text-[8px] text-stone-400 font-medium">{['Mo','Di','Mi','Do','Fr','Sa','So'][i]}</span>
            <div className={`w-2 h-2 rounded-full ${isDateDay ? 'bg-indigo-500' : 'bg-stone-200 dark:bg-stone-700'}`} />
          </div>
        ))}
        <button
          type="button"
          onClick={generateWeeklySummary}
          disabled={isGeneratingSummary || dates.length === 0}
          className="ml-2 px-3 py-1.5 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-[10px] font-semibold rounded-lg flex items-center gap-1 hover:bg-indigo-100 transition-colors disabled:opacity-50"
        >
          {isGeneratingSummary ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Sparkles size={12} aria-hidden="true" />}
          KI-Wochenfazit
        </button>
      </div>

      {aiSummary && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="mb-4 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800/50 p-3 rounded-2xl shrink-0">
          <div className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 mb-1">
            <Sparkles size={14} />
            <span className="text-xs font-bold uppercase tracking-wider">Dein KI-Trend: {aiSummary.trend}</span>
          </div>
          <p className="text-xs text-stone-700 dark:text-stone-300 leading-relaxed">{aiSummary.summary}</p>
        </motion.div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto pr-2 space-y-4 relative">
        {filteredDates.slice().reverse().map((date, index) => (
          <motion.div
            key={date.id}
            id={`entry-${date.date}`}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.1 }}
            className="relative pl-6"
          >
            {index !== filteredDates.length - 1 && (
              <div className="absolute left-[11px] top-6 bottom-[-24px] w-px bg-stone-200 dark:bg-stone-800" />
            )}

            <div className="absolute left-0 top-1.5 w-6 h-6 rounded-full bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center border-2 border-white dark:border-stone-900 z-10">
              <CalendarDays size={10} className="text-indigo-500" />
            </div>

            <div className="bg-stone-50 dark:bg-stone-800/50 rounded-2xl p-3 border border-stone-100 dark:border-stone-700">
              <div className="flex justify-between items-start mb-1">
                <div>
                  <h4 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{date.name}</h4>
                  <span className="text-[10px] text-stone-500 dark:text-stone-400">{date.type}</span>
                </div>
                <span className="text-[10px] font-medium text-stone-500 bg-white dark:bg-stone-800 px-2 py-0.5 rounded-full border border-stone-200 dark:border-stone-700">
                  {date.date}
                </span>
              </div>

              <div className="flex items-center gap-1.5 mb-2 mt-1">
                <Heart size={12} className={date.mood >= 80 ? "text-rose-500" : date.mood < 40 ? "text-amber-500" : "text-stone-400"} />
                <span className="text-xs font-medium text-stone-600 dark:text-stone-300">
                  Stimmung: {date.mood}%
                </span>
              </div>

              <div className="bg-white dark:bg-stone-800 p-2.5 rounded-xl border border-stone-100 dark:border-stone-700">
                <div className="flex items-center gap-1.5 mb-1 text-emerald-600 dark:text-emerald-400">
                  <TrendingUp size={12} />
                  <span className="text-[10px] font-bold uppercase tracking-wider">Lerneffekt</span>
                </div>
                <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed whitespace-pre-wrap">
                  {date.learning}
                </p>
              </div>
            </div>
          </motion.div>
        ))}
        {filteredDates.length === 0 && (
          <div className="text-center py-8 text-stone-500 dark:text-stone-400 text-sm">
            Keine Einträge für diese Filter gefunden.
          </div>
        )}
      </div>

      <AnimatePresence>
        {showAddForm && (
          <motion.div
            key="timeline-add-form"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="absolute inset-0 z-40 bg-white dark:bg-stone-800 rounded-3xl p-6 flex flex-col h-full border border-stone-200 dark:border-stone-700"
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <h3 className="font-semibold text-stone-900 dark:text-stone-100">Neuer Tagebucheintrag</h3>
              <button type="button" aria-label="Formular schließen"
                onClick={() => setShowAddForm(false)}
                className="p-2 text-stone-500 hover:text-stone-700 dark:hover:text-stone-300 rounded-full bg-stone-100 dark:bg-stone-800 transition-colors"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="verlauf-datum" className="block text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 mb-1.5">Datum</label>
                  <input
                    id="verlauf-datum"
                    name="verlauf-datum"
                    type="date"
                    value={newEntry.date}
                    onChange={e => setNewEntry({...newEntry, date: e.target.value})}
                    className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 text-stone-900 dark:text-stone-100"
                  />
                </div>
                <div>
                  <label htmlFor="verlauf-typ" className="block text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 mb-1.5">Date-Typ</label>
                  <select
                    id="verlauf-typ"
                    name="verlauf-typ"
                    value={newEntry.type}
                    onChange={e => setNewEntry({...newEntry, type: e.target.value})}
                    className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 text-stone-900 dark:text-stone-100"
                  >
                    <option>Erstes Date</option>
                    <option>Kennenlernen</option>
                    <option>Folgedate</option>
                    <option>Freunde treffen</option>
                    <option>Anderes</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="verlauf-aktivitaet" className="block text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 mb-1.5">Aktivität / Person</label>
                <input
                  id="verlauf-aktivitaet"
                  name="verlauf-aktivitaet"
                  type="text"
                  placeholder="z.B. Kaffee mit Anna"
                  value={newEntry.name}
                  onChange={e => setNewEntry({...newEntry, name: e.target.value})}
                  className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 text-stone-900 dark:text-stone-100"
                />
              </div>
              <div>
                <div className="flex justify-between items-end mb-1.5">
                  <label htmlFor="verlauf-stimmung" className="block text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                    Stimmung ({newEntry.mood}%)
                  </label>
                  <span className="text-[10px] text-stone-400">{newEntry.mood >= 75 ? 'Positiv' : newEntry.mood >= 40 ? 'Neutral' : 'Reflektierend'}</span>
                </div>
                <input
                  id="verlauf-stimmung"
                  name="verlauf-stimmung"
                  type="range"
                  min="0" max="100"
                  value={newEntry.mood}
                  onChange={e => setNewEntry({...newEntry, mood: Number(e.target.value)})}
                  className="w-full accent-indigo-500"
                />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label htmlFor="verlauf-notiz" className="block text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">Notiz / Lerneffekt</label>
                  <div className="flex gap-2">
                    <button type="button" onClick={startRecording} className={`text-[10px] font-medium flex items-center gap-1 px-2 py-1 rounded-md transition-colors ${isRecording ? 'bg-rose-50 text-rose-500 ' : 'bg-stone-100 dark:bg-stone-800 text-stone-500 hover:text-stone-700'}`}>
                      <Mic size={10} aria-hidden="true" /> {isRecording ? 'Höre zu...' : 'Sprache'}
                    </button>
                    <button type="button" onClick={handleGenerateQuestion} className="text-[10px] text-indigo-500 font-medium flex items-center gap-1 hover:text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-1 rounded-md">
                      <Sparkles size={10} aria-hidden="true" /> KI-Reflexion
                    </button>
                  </div>
                </div>
                <textarea
                  id="verlauf-notiz"
                  name="verlauf-notiz"
                  placeholder="Was hast du gelernt? Wie war es?"
                  value={newEntry.learning}
                  onChange={e => setNewEntry({...newEntry, learning: e.target.value})}
                  className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-[100px] resize-none text-stone-900 dark:text-stone-100"
                />
              </div>
            </div>

            <div className="pt-4 mt-auto border-t border-stone-100 dark:border-stone-700 shrink-0">
              <button
                type="button"
                onClick={handleSaveEntry}
                disabled={!newEntry.date || !newEntry.name.trim()}
                className="w-full bg-indigo-500 hover:bg-indigo-600 disabled:bg-stone-300 dark:disabled:bg-stone-700 text-white font-medium py-2.5 rounded-xl transition-colors text-sm flex items-center justify-center gap-2"
              >
                <CheckCircle size={16} aria-hidden="true" />
                Eintrag speichern
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
          </div>
  );
}
