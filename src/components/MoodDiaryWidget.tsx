import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer } from "recharts";
import { useState, useEffect, useCallback, useRef } from "react";
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../lib/AuthContext';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { istGastKonto } from '../lib/gastGrenze';
import { getUserStorageItem, setUserStorageItem } from '../lib/userScopedStorage';
import { BookHeart, Smile, Frown, Meh, Save, CheckCircle2, History } from 'lucide-react';

interface MoodEntry {
  id: string;
  date: string;
  mood: 'happy' | 'neutral' | 'sad';
  notes: string;
  timestamp: number;
}

function normalizeMoodHistory(raw: unknown): MoodEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    .map((item, idx): MoodEntry => ({
      id: typeof item.id === 'string' && item.id ? item.id : `mood-${idx}`,
      date: typeof item.date === 'string' ? item.date : '',
      mood: item.mood === 'happy' || item.mood === 'sad' ? item.mood : 'neutral',
      notes: typeof item.notes === 'string' ? item.notes : '',
      timestamp: typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : 0,
    }))
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function MoodDiaryWidget() {
  const { user } = useAuth();
  const [mood, setMood] = useState<'happy' | 'neutral' | 'sad' | null>(null);
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<MoodEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (successTimerRef.current !== null) clearTimeout(successTimerRef.current);
    };
  }, []);

  const fetchHistory = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      if (istGastKonto(user)) {
        const saved = getUserStorageItem('klar_mood_history');
        if (mountedRef.current && saved) {
          try {
            setHistory(normalizeMoodHistory(JSON.parse(saved)));
          } catch {
            setHistory([]);
          }
        }
        return;
      }
      const userRef = doc(db, 'users', user.uid);
      const userDoc = await getDoc(userRef);
      if (mountedRef.current && userDoc.exists()) {
        const data = userDoc.data();
        if (data.moodHistory) {
          setHistory(normalizeMoodHistory(data.moodHistory));
        }
      }
    } catch {
      if (mountedRef.current) {
        setErrorMsg("Verlauf konnte gerade nicht geladen werden.");
      }
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [user]);

  const toggleHistory = () => {
    const nextShow = !showHistory;
    setShowHistory(nextShow);
    setErrorMsg(null);
    if (nextShow && user && history.length === 0) {
      void fetchHistory();
    }
  };

  const handleSave = async () => {
    if (!user || !mood) return;
    setIsSaving(true);
    setErrorMsg(null);

    const newEntry: MoodEntry = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `mood-${Date.now()}`,
      date: new Date().toLocaleDateString('de-DE'),
      mood,
      notes,
      timestamp: Date.now()
    };

    try {
      let updatedHistory: MoodEntry[];
      if (istGastKonto(user)) {
        const saved = getUserStorageItem('klar_mood_history');
        let existingHistory: MoodEntry[] = [];
        if (saved) {
          try {
            existingHistory = normalizeMoodHistory(JSON.parse(saved));
          } catch {
            existingHistory = [];
          }
        }
        updatedHistory = [newEntry, ...existingHistory].slice(0, 365);
        setUserStorageItem('klar_mood_history', JSON.stringify(updatedHistory));
      } else {
        const userRef = doc(db, 'users', user.uid);
        const userDoc = await getDoc(userRef);

        const existingHistory = userDoc.exists() ? normalizeMoodHistory(userDoc.data().moodHistory) : [];
        updatedHistory = [newEntry, ...existingHistory].slice(0, 365);

        await updateDoc(userRef, { moodHistory: updatedHistory, updatedAt: new Date().toISOString() });
      }

      if (mountedRef.current) {
        setHistory(updatedHistory);
        setMood(null);
        setNotes('');
        setIsSuccess(true);
        if (successTimerRef.current !== null) clearTimeout(successTimerRef.current);
        successTimerRef.current = setTimeout(() => {
          setIsSuccess(false);
          successTimerRef.current = null;
        }, 3000);
      }
    } catch {
      if (mountedRef.current) {
        setErrorMsg("Eintrag konnte gerade nicht gespeichert werden. Bitte prüfe deine Verbindung.");
      }
    } finally {
      if (mountedRef.current) setIsSaving(false);
    }
  };

  const getMoodIcon = (m: string) => {
    switch (m) {
      case 'happy': return <Smile className="text-emerald-500" size={24} aria-hidden="true" />;
      case 'neutral': return <Meh className="text-amber-500" size={24} aria-hidden="true" />;
      case 'sad': return <Frown className="text-rose-500" size={24} aria-hidden="true" />;
      default: return null;
    }
  };

  const getRadarData = () => {
    const themes = { Aufregung: 0, Nervosität: 0, Freude: 0, Hoffnung: 0, Enttäuschung: 0 };
    history.forEach(entry => {
      const text = (entry.notes || '').toLowerCase();
      if (text.match(/(aufgeregt|spannend|aufregung|date)/)) themes.Aufregung += 1;
      if (text.match(/(nervös|angst|unsicher|sorge)/)) themes.Nervosität += 1;
      if (text.match(/(freude|glücklich|schön|toll|super)/)) themes.Freude += 1;
      if (text.match(/(hoffnung|optimistisch|vielleicht)/)) themes.Hoffnung += 1;
      if (text.match(/(schade|enttäuscht|doof|schlecht)/)) themes.Enttäuschung += 1;
    });
    const total = Math.max(1, Object.values(themes).reduce((a, b) => a + b, 0));
    return Object.entries(themes).map(([subject, count]) => ({
      subject,
      A: Math.round((count / total) * 100 + 0), // random baseline to show something
      fullMark: 100
    }));
  };

  return (
    <div className="bg-white dark:bg-stone-800 rounded-3xl p-5 shadow-sm border border-stone-100 dark:border-stone-700 relative overflow-hidden">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-brand/10 rounded-xl text-brand">
            <BookHeart size={20} aria-hidden="true" />
          </div>
          <h3 className="font-bold text-stone-900 dark:text-stone-100">Stimmungs-Tagebuch</h3>
        </div>
        <button
          type="button"
          onClick={toggleHistory}
          aria-label={showHistory ? "Verlauf schließen" : "Verlauf anzeigen"}
          aria-pressed={showHistory}
          className="text-stone-400 hover:text-brand dark:hover:text-brand-light transition-colors p-1"
          title="Verlauf anzeigen"
        >
          <History size={18} aria-hidden="true" />
        </button>
      </div>
      {errorMsg && (
        <div role="alert" className="mb-3 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/20 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      <AnimatePresence mode="wait">
        {showHistory ? (
          <motion.div
            key="history"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="space-y-3 mt-4"
          >
            {isLoading ? (
              <div className="text-center py-4 text-stone-500 text-sm ">Lade Verlauf...</div>
            ) : history.length > 0 ? (
              <div className="space-y-4">
                <div className="h-48 w-full bg-stone-50 dark:bg-stone-800/50 rounded-2xl p-2 border border-stone-100 dark:border-stone-700">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart cx="50%" cy="50%" outerRadius="70%" data={getRadarData()}>
                      <PolarGrid stroke="#e7e5e4" />
                      <PolarAngleAxis dataKey="subject" tick={{ fontSize: 10, fill: '#78716c' }} />
                      <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
                      <Radar name="Themen" dataKey="A" stroke="#10b981" fill="#10b981" fillOpacity={0.4} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
                <div className="max-h-60 overflow-y-auto pr-2 space-y-3">
                  {history.map((entry) => (
                    <div key={entry.id} className="p-3 bg-stone-50 dark:bg-stone-800/50 rounded-2xl border border-stone-100 dark:border-stone-700">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-stone-500 dark:text-stone-400">{entry.date}</span>
                        {getMoodIcon(entry.mood)}
                      </div>
                      {entry.notes && (
                        <p className="text-sm text-stone-700 dark:text-stone-300 italic">"{entry.notes}"</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center py-6 text-stone-500 text-sm">
                Noch keine Einträge vorhanden.
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="w-full py-2 bg-stone-100 dark:bg-stone-700 hover:bg-stone-200 dark:hover:bg-stone-600 text-stone-600 dark:text-stone-200 text-xs font-medium rounded-xl mt-2 transition-colors"
            >
              Zurück zum Eintrag
            </button>
          </motion.div>
        ) : (
          <motion.div
            key="entry"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {isSuccess ? (
              <div className="flex flex-col items-center justify-center py-8 text-emerald-500">
                <CheckCircle2 size={48} className="mb-3" aria-hidden="true" />
                <p className="font-medium">Tagebucheintrag gespeichert!</p>
              </div>
            ) : (
              <>
                <p className="text-sm text-stone-600 dark:text-stone-400 mb-4">
                  Wie war dein Date oder deine letzte Interaktion? Halte deine Gedanken fest.
                </p>

                <div className="flex justify-center gap-4 mb-4">
                  <button
                    type="button"
                    aria-label="Stimmung: schlecht"
                    aria-pressed={mood === 'sad'}
                    onClick={() => { setMood('sad'); setErrorMsg(null); }}
                    className={`p-3 rounded-full transition-all ${mood === 'sad' ? 'bg-rose-100 dark:bg-rose-900/30 ring-2 ring-rose-500 scale-110' : 'bg-stone-100 dark:bg-stone-700 text-stone-400 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-600'}`}
                  >
                    <Frown size={28} aria-hidden="true" className={mood === 'sad' ? 'text-rose-500' : ''} />
                  </button>
                  <button
                    type="button"
                    aria-label="Stimmung: neutral"
                    aria-pressed={mood === 'neutral'}
                    onClick={() => { setMood('neutral'); setErrorMsg(null); }}
                    className={`p-3 rounded-full transition-all ${mood === 'neutral' ? 'bg-amber-100 dark:bg-amber-900/30 ring-2 ring-amber-500 scale-110' : 'bg-stone-100 dark:bg-stone-700 text-stone-400 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-600'}`}
                  >
                    <Meh size={28} aria-hidden="true" className={mood === 'neutral' ? 'text-amber-500' : ''} />
                  </button>
                  <button
                    type="button"
                    aria-label="Stimmung: gut"
                    aria-pressed={mood === 'happy'}
                    onClick={() => { setMood('happy'); setErrorMsg(null); }}
                    className={`p-3 rounded-full transition-all ${mood === 'happy' ? 'bg-emerald-100 dark:bg-emerald-900/30 ring-2 ring-emerald-500 scale-110' : 'bg-stone-100 dark:bg-stone-700 text-stone-400 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-600'}`}
                  >
                    <Smile size={28} aria-hidden="true" className={mood === 'happy' ? 'text-emerald-500' : ''} />
                  </button>
                </div>

                <AnimatePresence>
                  {mood && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      className="space-y-3"
                    >
                      <textarea
                        aria-label="Notizen zur Stimmung"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Was lief gut? Was würdest du beim nächsten Mal anders machen?"
                        className="w-full bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent resize-none h-24"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSave()}
                        disabled={isSaving}
                        className="w-full flex items-center justify-center gap-2 bg-brand text-white py-2.5 rounded-xl text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                      >
                        {isSaving ? (
                          <div className="w-5 h-5 bg-white/50 rounded-full animate-pulse" />
                        ) : (
                          <>
                            <Save size={16} aria-hidden="true" /> Eintrag speichern
                          </>
                        )}
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
