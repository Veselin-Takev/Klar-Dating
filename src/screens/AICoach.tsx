import { getUserStorageItem, klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useMemo, useRef } from "react";
import { Search, Archive, Sparkles, BookOpen, Send, CalendarHeart, MapPin, MessageCircle, ChevronDown, Calendar as CalendarIcon, ClipboardCheck, Theater, Mic, Bookmark, Copy, Check, Trash2, Loader2 } from 'lucide-react';
import { askAICoach, askAICoachStructured } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { allProfiles } from "../data";
import {
  parseCoachJournalEntries,
  parseDailyMoodForDate,
  parseStringList,
  type CoachJournalEntry as JournalEntry,
} from "../lib/storageParsers";

import { VoiceJournalWidget } from "../components/VoiceJournalWidget";
import { DateCalendar } from "../components/DateCalendar";
import { CoachGoalTracker } from "../components/CoachGoalTracker";
import { BioOptimizerWidget } from "../components/BioOptimizerWidget";
import { UserCircle } from "lucide-react";
import { Target, TrendingUp } from "lucide-react";
import { SentimentAnalyticsWidget } from "../components/SentimentAnalyticsWidget";
import { DailyCheckinWidget } from "../components/DailyCheckinWidget";
import { CheckinTimelineWidget } from "../components/CheckinTimelineWidget";
import { SAVED_ICEBREAKERS_CHANGED_EVENT } from "../components/DailyIcebreakerWidget";
import { Antworttext } from "../components/Antworttext";

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: (event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string; isFinal: boolean }>> }) => void;
  onerror: ((event: { error?: string }) => void) | null;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function createSafeId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `journal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatJournalDate(raw: string): string {
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const parsed = localMatch
    ? new Date(Number(localMatch[1]), Number(localMatch[2]) - 1, Number(localMatch[3]))
    : new Date(raw);
  return Number.isNaN(parsed.getTime()) ? (raw || '—') : parsed.toLocaleDateString('de-DE');
}

export default function AICoach() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);

  const [activeTab, setActiveTab] = useState<'chat' | 'planner' | 'calendar' | 'recap' | 'scenario' | 'goals' | 'bio' | 'analytics' | 'icebreakers'>('chat');
  const [copiedIcebreaker, setCopiedIcebreaker] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncStorage = () => setStorageTick(prev => prev + 1);
    window.addEventListener(SAVED_ICEBREAKERS_CHANGED_EVENT, syncStorage);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(SAVED_ICEBREAKERS_CHANGED_EVENT, syncStorage);
      window.removeEventListener('storage', syncStorage);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const { savedIcebreakers, coachTone, dailyMood, journalEntries } = useMemo(() => {
    if (authLoading || !activeUid) {
      return {
        savedIcebreakers: [] as string[],
        coachTone: 'motivierend',
        dailyMood: null as string | null,
        journalEntries: [] as JournalEntry[],
      };
    }
    const tickSnapshot = storageTick;
    void tickSnapshot;
    const storedIcebreakers = klarStorage.getItem('klar_saved_icebreakers');
    return {
      savedIcebreakers: storedIcebreakers ? parseStringList(storedIcebreakers) : [],
      coachTone: klarStorage.getItem('klar_coach_tone') || 'motivierend',
      dailyMood: parseDailyMoodForDate(klarStorage.getItem('klar_daily_mood')),
      journalEntries: parseCoachJournalEntries(klarStorage.getItem('klar_journal_entries')),
    };
  }, [activeUid, authLoading, storageTick]);

  const deleteIcebreaker = (text: string) => {
    if (authLoading || !activeUid) return;
    const updated = savedIcebreakers.filter(t => t !== text);
    klarStorage.setItem('klar_saved_icebreakers', JSON.stringify(updated));
    setStorageTick(prev => prev + 1);
    window.dispatchEvent(new Event(SAVED_ICEBREAKERS_CHANGED_EVENT));
  };

  const [coachNotice, setCoachNotice] = useState<string | null>(null);

  const copyIcebreaker = (text: string) => {
    if (!navigator.clipboard?.writeText) {
      setCoachNotice("Zwischenablage ist in diesem Browser nicht verfügbar.");
      return;
    }
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedIcebreaker(text);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedIcebreaker(null);
        copyTimerRef.current = null;
      }, 2000);
    }).catch(() => {
      setCoachNotice("Kopieren in die Zwischenablage fehlgeschlagen.");
    });
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [messages, setMessages] = useState<{role: 'user'|'ai', text: string}[]>([
    { role: 'ai', text: 'Hallo! Ich bin dein Klar KI-Coach. Ich helfe dir dabei, ein authentisches Profil zu erstellen, Icebreaker zu finden oder dir Feedback zu geben. Wie kann ich dir helfen?' }
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mountedRef = useRef(true);
  const chatSessionRef = useRef(0);
  const scenarioSessionRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("SpeechRecognition" in window || "webkitSpeechRecognition" in window)) {
      return;
    }
    const speechWindow = window as Window & {
      SpeechRecognition?: BrowserSpeechRecognitionConstructor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
    };
    const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const rec = new SpeechRecognition();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "de-DE";

    rec.onresult = (event) => {
      let finalTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const result = event.results[i]?.[0];
        if (result?.isFinal) finalTranscript += result.transcript;
      }
      if (finalTranscript && mountedRef.current) {
        setInput(prev => prev + (prev ? " " : "") + finalTranscript);
      }
    };

    rec.onerror = () => {
      if (mountedRef.current) {
        setIsRecordingVoice(false);
        setCoachNotice("Spracheingabe wurde unterbrochen oder ist nicht verfügbar.");
      }
    };

    rec.onend = () => {
      if (mountedRef.current) setIsRecordingVoice(false);
    };

    recognitionRef.current = rec;
    return () => {
      recognitionRef.current = null;
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if recognition was never started
      }
    };
  }, []);

  const toggleVoiceRecording = () => {
    const rec = recognitionRef.current;
    if (!rec) {
      setCoachNotice("Dein Browser unterstützt keine Spracheingabe.");
      return;
    }
    try {
      if (isRecordingVoice) {
        rec.stop();
        setIsRecordingVoice(false);
      } else {
        rec.start();
        setIsRecordingVoice(true);
      }
    } catch {
      setIsRecordingVoice(false);
      setCoachNotice("Spracheingabe konnte nicht gestartet werden.");
    }
  };

  // Date Planner State
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [customPlanPartner, setCustomPlanPartner] = useState<string>("");
  const [datePlans, setDatePlans] = useState<string>("");
  const [dateMood, setDateMood] = useState<'Casual' | 'Romantic' | 'Adventure'>('Casual');
  const [dateLocation, setDateLocation] = useState<string>("");
  const [isPlanning, setIsPlanning] = useState(false);

  // Date Recap / Journal State
  const [recapProfileId, setRecapProfileId] = useState<string>("");
  const [customRecapPartner, setCustomRecapPartner] = useState<string>("");
  const [pros, setPros] = useState<string[]>(['', '', '']);
  const [cons, setCons] = useState<string[]>(['', '', '']);
  const [recapResult, setRecapResult] = useState<string>("");

  const [isGeneratingRecap, setIsGeneratingRecap] = useState(false);

  // Scenario State
  const [scenario, setScenario] = useState<string>("erstes_date");
  const [scenarioMessages, setScenarioMessages] = useState<{role: 'user'|'ai', text: string}[]>([]);
  const [scenarioInput, setScenarioInput] = useState("");
  const [isScenarioLoading, setIsScenarioLoading] = useState(false);
  const [scenarioStarted, setScenarioStarted] = useState(false);

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;

    const session = chatSessionRef.current;
    setMessages(prev => [...prev, { role: 'user', text: trimmed }]);
    setInput("");
    setIsLoading(true);

    try {
      const tonePrompt = "Bitte antworte im folgenden Tonfall: " + coachTone + ".\n\n";
      const response = await askAICoach(tonePrompt + trimmed);
      if (mountedRef.current && chatSessionRef.current === session) {
        setMessages(prev => [...prev, { role: 'ai', text: response }]);
      }
    } catch (e) {
      if (mountedRef.current && chatSessionRef.current === session) {
        setMessages(prev => [...prev, { role: 'ai', text: (e instanceof Error ? e.message : String(e)) || 'Entschuldigung, es gab ein Problem bei der Verarbeitung.' }]);
      }
    } finally {
      if (mountedRef.current && chatSessionRef.current === session) setIsLoading(false);
    }
  };

  const handlePlanDate = async () => {
    if (isPlanning) return;

    const verbindung = selectedProfileId ? allProfiles.find(p => p.id === selectedProfileId) : undefined;
    const trimmedPartner = customPlanPartner.trim();

    const partnerLabel = verbindung ? `${verbindung.name} (Alter: ${verbindung.age})` : (trimmedPartner || "ein erstes Kennenlernen");
    const planStorageKey = verbindung ? verbindung.id : (trimmedPartner ? `custom_${trimmedPartner.toLowerCase().slice(0, 40)}` : "general");

    setIsPlanning(true);
    setDatePlans("");

    const savedInterests = getUserStorageItem('userInterests');
    const userInterests = parseStringList(savedInterests).join(", ") || "Nicht angegeben";

    const savedDatePrefs = klarStorage.getItem("datePreferences");
    const datePreferences = savedDatePrefs ? savedDatePrefs : "Keine spezifischen Präferenzen gespeichert.";

    const profileContext = verbindung
      ? `Das Profil von ${verbindung.name}: "${verbindung.bio}"\n    Interessen von ${verbindung.name}: ${verbindung.interests.join(", ")}`
      : `Anlass / Verbindung: ${partnerLabel}`;

    const vibeLabel = dateMood === 'Romantic' ? 'Romantisch' : dateMood === 'Adventure' ? 'Abenteuer' : 'Entspannt';
    const prompt = `Erstelle als Dating-Coach 3 lokale, thematisch passende Date-Ideen für ein Treffen mit ${partnerLabel}.
    Das Date soll diesen Vibe haben: ${vibeLabel}.
    Standort: ${dateLocation ? dateLocation : 'Nicht spezifisch angegeben, bitte allgemeine aber konkrete Orte vorschlagen.'}
    ${profileContext}
    Meine Interessen: ${userInterests}
    Meine Date-Präferenzen (aus vergangenem Feedback): ${datePreferences}

    Gib für jede Idee an:
    1. Einen spezifischen, unverfänglichen Ort / Art von Location (wenn Standort angegeben, dann realistische Beispiele dafür).
    2. Warum diese Idee besonders gut zu unseren gemeinsamen Interessen, den Interessen der Verbindung oder meinen Date-Präferenzen passt.
    3. 1-2 spezifische Icebreaker oder Gesprächsaufhänger für genau dieses Date.

    Antworte in einem übersichtlichen, freundlichen und motivierenden Format, formatiere die 3 Ideen strukturiert.`;

    try {
      const response = await askAICoach(prompt);
      if (!mountedRef.current) return;
      setDatePlans(response);
      klarStorage.setItem(`klar_date_plan_${planStorageKey}`, response);

      const parsedDatesPlanned = parseInt(klarStorage.getItem("stats_dates_planned") || "0", 10);
      const datesPlanned = Number.isFinite(parsedDatesPlanned) && parsedDatesPlanned > 0 ? parsedDatesPlanned : 0;
      klarStorage.setItem("stats_dates_planned", (datesPlanned + 1).toString());
      window.dispatchEvent(new Event('klar_interaction_updated'));
    } catch (e) {
      if (mountedRef.current) {
        setDatePlans((e instanceof Error ? e.message : String(e)) || "Fehler bei der Date-Planung. Bitte versuche es später noch einmal.");
      }
    } finally {
      if (mountedRef.current) setIsPlanning(false);
    }
  };

  const handleVoiceSave = (rawText: string, analysis: string) => {
    if (authLoading || !activeUid) return;
    const selectedProfile = recapProfileId ? allProfiles.find(p => p.id === recapProfileId) : undefined;
    const partnerName = selectedProfile?.name || customRecapPartner.trim() || 'Sprachnotiz';
    const newEntry: JournalEntry = {
      id: createSafeId(),
      profileId: selectedProfile?.id || 'custom',
      partnerName,
      date: new Date().toISOString(),
      pros: [],
      cons: [],
      recap: `Sprachnotiz: "${rawText}"\n\nKI-Fazit: ${analysis}`,
    };
    const existing = parseCoachJournalEntries(klarStorage.getItem("klar_journal_entries"));
    const updated = [newEntry, ...existing];
    klarStorage.setItem("klar_journal_entries", JSON.stringify(updated));
    setStorageTick(prev => prev + 1);
  };

  const handleGenerateRecap = async () => {
    if (isGeneratingRecap || (pros.every(p => !p.trim()) && cons.every(c => !c.trim()))) return;

    const verbindung = recapProfileId ? allProfiles.find(p => p.id === recapProfileId) : undefined;
    const trimmedPartner = customRecapPartner.trim();

    const partnerDisplayName = verbindung?.name || trimmedPartner || "deiner Verbindung";
    const partnerHeader = verbindung ? `${verbindung.name} (Alter: ${verbindung.age})` : partnerDisplayName;

    setIsGeneratingRecap(true);
    setRecapResult("");

    const profileSection = verbindung ? `Das Profil von ${verbindung.name}: "${verbindung.bio}"\n` : "";
    const prompt = `Analysiere als Dating-Coach dieses Date-Feedback und erstelle ein "AI Date Debrief" für das Date mit ${partnerHeader}.

${profileSection}Feedback vom Date:
Pros (Was lief gut):
${pros.filter(p => p.trim()).map((p, i) => `${i + 1}. ${p}`).join('\n')}
Cons (Was lief nicht so gut):
${cons.filter(c => c.trim()).map((c, i) => `${i + 1}. ${c}`).join('\n')}

Bitte formatiere die Antwort klar strukturiert in drei Hauptbereiche:
1. Key Learnings (Was können wir aus diesem Date über deine Präferenzen lernen?)
2. Connection Highlights (Was war besonders an der Dynamik?)
3. Potential Next Steps (Vorschläge für ein nächstes Date oder wie man am besten im Kontakt bleibt)

Halte es ermutigend und hilfreich.`;

    try {
      const response = await askAICoachStructured(prompt);
      if (!mountedRef.current) return;

      const cleanResponse = response.text || "";
      const extractedPrefs = response.preferences || "";

      if (extractedPrefs) {
        klarStorage.setItem("datePreferences", extractedPrefs);
      }

      const newEntry: JournalEntry = {
        id: createSafeId(),
        profileId: verbindung?.id || 'custom',
        partnerName: verbindung?.name || trimmedPartner || 'Allgemeines Date',
        date: new Date().toISOString(),
        pros: pros.filter(p => p.trim()),
        cons: cons.filter(c => c.trim()),
        recap: cleanResponse,
        preferencesExtracted: extractedPrefs
      };

      const existingEntries = parseCoachJournalEntries(klarStorage.getItem('klar_journal_entries'));
      const updatedEntries = [newEntry, ...existingEntries];
      klarStorage.setItem('klar_journal_entries', JSON.stringify(updatedEntries));
      setStorageTick(prev => prev + 1);
      setRecapResult(cleanResponse);
    } catch (e) {
      if (mountedRef.current) {
        setRecapResult((e instanceof Error ? e.message : String(e)) || "Fehler beim Erstellen der Zusammenfassung. Bitte versuche es später nochmal.");
      }
    } finally {
      if (mountedRef.current) setIsGeneratingRecap(false);
    }
  };

  const handleStartScenario = async () => {
    if (isScenarioLoading) return;
    const session = ++scenarioSessionRef.current;
    setScenarioStarted(true);
    setIsScenarioLoading(true);
    setScenarioMessages([]);

    let systemPrompt = "";
    if (scenario === 'erstes_date') {
      systemPrompt = "Lass uns ein erstes Date simulieren. Du spielst mein Date. Beginne das Gespräch mit einer Begrüßung im Café.";
    } else if (scenario === 'peinliches_schweigen') {
      systemPrompt = "Wir sind auf einem Date und es ist gerade ein peinliches Schweigen entstanden. Du schaust mich fragend an. Antworte kurz als mein Date und warte auf meine Reaktion.";
    } else if (scenario === 'ghosting') {
      systemPrompt = "Ich möchte üben, jemandem höflich abzusagen (Ghosting vermeiden). Du hast mich nach einem zweiten Date gefragt. Wie reagierst du auf meine Absage?";
    } else if (scenario === 'flirten') {
      systemPrompt = "Lass uns flirten üben. Schreibe mir als Verbindung auf einer Dating-App eine leicht flirtende Eröffnungsnachricht.";
    }

    try {
      const response = await askAICoach(`Simuliere ein Dating-Rollenspiel. Szenario: ${systemPrompt}. Antworte in der Rolle als mein Date/Verbindung. Gib mir kein Coaching in dieser Nachricht, sondern spiele nur die Rolle.`);
      if (mountedRef.current && scenarioSessionRef.current === session) {
        setScenarioMessages([{ role: 'ai', text: response }]);
      }
    } catch {
      if (mountedRef.current && scenarioSessionRef.current === session) {
        setScenarioMessages([{ role: 'ai', text: "Fehler beim Starten des Szenarios." }]);
      }
    } finally {
      if (mountedRef.current && scenarioSessionRef.current === session) setIsScenarioLoading(false);
    }
  };

  const handleScenarioSend = async () => {
    const trimmed = scenarioInput.trim();
    if (!trimmed || isScenarioLoading) return;

    const session = scenarioSessionRef.current;
    const newMessages = [...scenarioMessages, { role: 'user', text: trimmed } as const];
    setScenarioMessages(newMessages);
    setScenarioInput("");
    setIsScenarioLoading(true);

    const conversationHistory = newMessages.map(m => `${m.role === 'user' ? 'Ich' : 'Du'}: ${m.text}`).join('\n');

    try {
      const response = await askAICoach(`Wir sind in einem Dating-Rollenspiel.\nBisheriger Verlauf:\n${conversationHistory}\n\nAntworte als mein Date auf meine letzte Nachricht. Bleibe in deiner Rolle.`);
      if (mountedRef.current && scenarioSessionRef.current === session) {
        setScenarioMessages(prev => [...prev, { role: 'ai', text: response }]);
      }
    } catch {
      if (mountedRef.current && scenarioSessionRef.current === session) {
        setScenarioMessages(prev => [...prev, { role: 'ai', text: "Fehler beim Verarbeiten." }]);
      }
    } finally {
      if (mountedRef.current && scenarioSessionRef.current === session) setIsScenarioLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-light-bg dark:bg-dark-bg">
      <div className="flex flex-col p-4 border-b border-stone-100 dark:border-stone-700 bg-white/80 dark:bg-black/80  sticky top-0 z-10 gap-4">
        <div className="flex items-center">
          <Sparkles size={24} className="text-brand dark:text-brand-light mr-3" />
          <h1 className="font-medium text-lg font-serif">Klar Coach</h1>
        </div>

        <div role="tablist" aria-label="Coach-Bereiche" className="flex bg-stone-100 dark:bg-stone-800 rounded-xl p-1 overflow-x-auto hide-scrollbar">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => setActiveTab('chat')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'chat' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <MessageCircle size={16} />
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'planner'}
            onClick={() => setActiveTab('planner')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'planner' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <CalendarHeart size={16} aria-hidden="true" />
            Planer
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'calendar'}
            onClick={() => setActiveTab('calendar')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'calendar' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <CalendarIcon size={16} aria-hidden="true" />
            Kalender
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recap'}
            onClick={() => setActiveTab('recap')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'recap' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <BookOpen size={16} />
            Journal
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'scenario'}
            onClick={() => setActiveTab('scenario')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'scenario' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <Theater size={16} />
            Szenarien
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'goals'}
            onClick={() => setActiveTab('goals')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'goals' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <Target size={16} />
            Ziele
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bio'}
            onClick={() => setActiveTab('bio')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'bio' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <UserCircle size={16} />
            Bio-Tuning
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'icebreakers'}
            onClick={() => setActiveTab('icebreakers')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'icebreakers' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <Bookmark size={16} />
            Icebreaker
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            onClick={() => setActiveTab('analytics')}
            className={`flex-none px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 ${activeTab === 'analytics' ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-sm' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-300'}`}
          >
            <TrendingUp size={16} />
            Analyse
          </button>
        </div>
      </div>

      {activeTab === 'chat' && (
        <>


          <div className="px-4 pt-2 flex justify-between items-center">
            <div className="flex gap-2">
              <button type="button" aria-label="Suche ein- oder ausblenden"
                onClick={() => setShowSearch(!showSearch)}
                className={`p-1.5 rounded-full ${showSearch ? 'bg-brand/10 text-brand dark:bg-brand-light/10 dark:text-brand-light' : 'text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800'}`}
              >
                <Search size={16} />
              </button>
              <button
                type="button"
                aria-label="Chat archivieren"
                onClick={() => {
                  chatSessionRef.current += 1;
                  setIsLoading(false);
                  setCoachNotice('Chat archiviert.');
                  setMessages([{ role: 'ai', text: 'Neuer Chat gestartet! Wie kann ich helfen?' }]);
                }}
                className="p-1.5 rounded-full text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
                title="Chat archivieren"
              >
                <Archive size={16} />
              </button>
            </div>
            <select
              id="coach-tonfall"
              name="coach-tonfall"
              aria-label="Tonfall des Coaches"
              value={coachTone}
              onChange={(e) => {
                if (authLoading || !activeUid) return;
                klarStorage.setItem('klar_coach_tone', e.target.value);
                setStorageTick(prev => prev + 1);
              }}
              className="text-xs bg-stone-100 dark:bg-stone-800 border-none rounded-full px-3 py-1.5 text-stone-600 dark:text-stone-300 focus:ring-0 cursor-pointer outline-none"
            >
              <option value="motivierend">Motivierend 🌟</option>
              <option value="humorvoll">Humorvoll 😄</option>
              <option value="direkt">Direkt & Klar 🎯</option>
            </select>
          </div>
          {coachNotice && (
            <div role="status" className="mx-4 mt-2 rounded-xl bg-stone-100 dark:bg-stone-800 px-3 py-2 text-xs text-stone-700 dark:text-stone-300 flex items-center justify-between gap-2">
              <span>{coachNotice}</span>
              <button type="button" onClick={() => setCoachNotice(null)} className="underline text-stone-500">Schließen</button>
            </div>
          )}

          {showSearch && (
            <div className="px-4 py-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  id="coach-verlaufsuche"
                  name="coach-verlaufsuche"
                  aria-label="Verlauf durchsuchen"
                  type="text"
                  placeholder="Verlauf durchsuchen..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-stone-100 dark:bg-stone-800 border-none rounded-xl pl-9 pr-4 py-2 text-sm focus:ring-2 focus:ring-brand/20 outline-none"
                />
              </div>
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">


            {messages.filter(msg => (msg?.text || '').toLowerCase().includes((searchQuery || '').toLowerCase())).map((msg, idx) => (
              <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-tr-sm'
                    : 'bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-tl-sm shadow-sm'
                }`}>
                  {/* 14.08.2026: Hier stand `{msg.text}` mit
                      `whitespace-pre-wrap`. Das Modell antwortet in Markdown,
                      und auf dem Bildschirm standen die Sternchen wörtlich:
                      „* **Option 1 (Werte):** …". Die eigene Nachricht bleibt
                      unveraendert — was der Mensch getippt hat, wird nicht
                      umgedeutet. */}
                  {msg.role === 'user'
                    ? <span className="whitespace-pre-wrap">{msg.text}</span>
                    : <Antworttext text={msg.text} />}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm">
                  <span className="flex gap-1">
                    <span className="w-1.5 h-1.5 bg-stone-400 rounded-full " style={{ animationDelay: '0ms' }}></span>
                    <span className="w-1.5 h-1.5 bg-stone-400 rounded-full " style={{ animationDelay: '150ms' }}></span>
                    <span className="w-1.5 h-1.5 bg-stone-400 rounded-full " style={{ animationDelay: '300ms' }}></span>
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="px-4 pt-2">
            <div className="flex gap-2 overflow-x-auto hide-scrollbar pb-2">
              {dailyMood && (
                <button
                  type="button"
                  onClick={() => {
                    const text = `Ich fühle mich heute in Bezug auf mein Dating-Leben ${dailyMood}. Bitte gib mir 3 konkrete, personalisierte Tipps für den heutigen Abend, wie ich mit dieser Stimmung am besten umgehe (z.B. bezüglich Self-Care, Chat-Verhalten oder Date-Vorbereitung).`;
                    setInput(text);
                  }}
                  className="shrink-0 whitespace-nowrap px-3 py-1.5 bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light rounded-full text-xs font-bold hover:bg-brand/20 transition-colors flex items-center gap-1"
                >
                  <Sparkles size={12} /> Tipps für heute
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const goal = getUserStorageItem('userGoal');
                  const goalContext = goal === "relationship" ? "für eine feste Beziehung" : "für ein entspanntes Kennenlernen";
                  const text = `Schreibe mir 3 witzige und lockere Eisbrecher-Nachrichten ${goalContext}.`;
                  setInput(text);
                }}
                className="shrink-0 whitespace-nowrap px-3 py-1.5 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-full text-xs font-medium hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
              >
                😂 Witzig & Locker
              </button>
              <button
                type="button"
                onClick={() => {
                  const goal = getUserStorageItem('userGoal');
                  const goalContext = goal === "relationship" ? "für eine feste Beziehung" : "für ein entspanntes Kennenlernen";
                  const text = `Schreibe mir 3 tiefgründige und aufrichtige Eisbrecher-Nachrichten ${goalContext}.`;
                  setInput(text);
                }}
                className="shrink-0 whitespace-nowrap px-3 py-1.5 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-full text-xs font-medium hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
              >
                🥰 Aufrichtig & Tiefgründig
              </button>
              <button
                type="button"
                onClick={() => {
                  const goal = getUserStorageItem('userGoal');
                  const goalContext = goal === "relationship" ? "für eine feste Beziehung" : "für ein entspanntes Kennenlernen";
                  const text = `Schreibe mir 3 direkte und selbstbewusste Eisbrecher-Nachrichten ${goalContext}, die schnell auf ein Date abzielen.`;
                  setInput(text);
                }}
                className="shrink-0 whitespace-nowrap px-3 py-1.5 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-full text-xs font-medium hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
              >
                🎯 Direkt & Selbstbewusst
              </button>
              <button
                type="button"
                onClick={() => {
                  const bio = getUserStorageItem('klar_user_bio') || "Keine Bio";
                  const interests = getUserStorageItem('userInterests') || "Keine Interessen";
                  const goal = getUserStorageItem('userGoal');
                  const goalContext = goal === "relationship" ? "eine feste Beziehung" : "ein entspanntes Kennenlernen";

                  const text = `Bitte mache eine Deep Analysis meines Profils. Bio: "${bio}". Interessen: ${interests}. Ziel: ${goalContext}. Gib mir 3 datenbasierte, spezifische Verbesserungsvorschläge, um mein Profil attraktiver zu machen.`;
                  setInput(text);
                }}
                className="shrink-0 whitespace-nowrap px-3 py-1.5 bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light rounded-full text-xs font-medium hover:bg-brand/20 dark:hover:bg-brand-light/20 transition-colors"
              >
                🔍 Deep Analysis
              </button>
            </div>
          </div>

          <div className="p-4 bg-white dark:bg-stone-800 border-t border-stone-100 dark:border-stone-700 pb-safe">
            <div className="flex gap-2">
              <button
                type="button"
                aria-label="Spracheingabe umschalten"
                onClick={toggleVoiceRecording}
                className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors shrink-0 ${isRecordingVoice ? 'bg-rose-100 text-rose-500 ' : 'bg-stone-100 dark:bg-stone-900 text-stone-500 dark:text-stone-400 hover:bg-stone-200 dark:hover:bg-stone-700 border border-transparent dark:border-stone-700'}`}
              >
                {/* BEFUND 14.08.2026: Im RUHEZUSTAND stand hier ein
                    durchgestrichenes Mikrofon. Das liest sich wie
                    „abgeschaltet" — dabei ist es die Aufforderung, zu
                    sprechen. Der laufende Zustand ist schon am Puls und an
                    der Farbe erkennbar (siehe className oben). */}
                <Mic size={20} />
              </button>
              <input
                id="coach-nachricht"
                name="coach-nachricht"
                aria-label="Nachricht an den KI-Coach"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isLoading) void handleSend();
                }}
                placeholder="Frag nach Tipps oder sprich..."
                className="flex-1 bg-stone-100 dark:bg-stone-900 border border-transparent dark:border-stone-700 rounded-xl px-4 py-3 text-sm focus:outline-none"
              />
              <button
                type="button"
                aria-label="Nachricht senden"
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="px-4 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl disabled:opacity-50 transition-opacity"
              >
                <Send size={20} />
              </button>
            </div>
          </div>
        </>
      )}
      {activeTab === 'planner' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
            <h3 className="text-lg font-medium mb-2 text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <MapPin className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
              KI Date-Planer
            </h3>
            <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
              Wähle eine Verbindung aus, um maßgeschneiderte Date-Ideen mit passenden Icebreakern zu erhalten.
            </p>

            <div className="space-y-3">
              {allProfiles.length > 0 ? (
                <div className="relative">
                  <select
                    id="dateplaner-verbindung"
                    name="dateplaner-verbindung"
                    aria-label="Verbindung für Date-Planung auswählen"
                    value={selectedProfileId}
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                    className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 appearance-none"
                  >
                    <option value="">Allgemeines Date / eigene Eingabe</option>
                    {allProfiles.map(profile => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name} ({profile.age})
                      </option>
                    ))}
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-stone-500">
                    <ChevronDown size={16} />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="dateplaner-partner" className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2 block">Verbindung oder Anlass (optional):</label>
                  <input
                    id="dateplaner-partner"
                    name="dateplaner-partner"
                    type="text"
                    value={customPlanPartner}
                    onChange={(e) => setCustomPlanPartner(e.target.value)}
                    placeholder="z.B. Alex oder Erstes Kennenlernen"
                    className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </div>
              )}

              <div>
                <label htmlFor="dateplaner-ort" className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2 block">Stadt / Region (optional):</label>
                <div className="relative">
                  <input
                    id="dateplaner-ort"
                    name="dateplaner-ort"
                    type="text"
                    value={dateLocation}
                    onChange={(e) => setDateLocation(e.target.value)}
                    placeholder="z.B. Berlin Kreuzberg oder München"
                    className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 pl-10 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                  <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none text-stone-500">
                    <MapPin size={16} />
                  </div>
                </div>
              </div>
              <div>
                <span className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2 block">Date Vibe wählen:</span>
                <div className="flex gap-2">
                  {([
                    { value: 'Casual', label: 'Entspannt' },
                    { value: 'Romantic', label: 'Romantisch' },
                    { value: 'Adventure', label: 'Abenteuer' },
                  ] as const).map(({ value: mood, label }) => (
                    <button
                      type="button"
                      aria-pressed={dateMood === mood}
                      key={mood}
                      onClick={() => setDateMood(mood)}
                      className={`flex-1 py-2 px-3 rounded-xl text-xs font-medium transition-colors border ${
                        dateMood === mood
                          ? 'bg-brand/10 dark:bg-brand-light/10 border-brand/30 dark:border-brand-light/30 text-brand dark:text-brand-light'
                          : 'bg-stone-50 dark:bg-stone-950 border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={handlePlanDate}
                disabled={isPlanning}
                className="w-full py-3 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isPlanning ? (
                  <>
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    Plane Date...
                  </>
                ) : (
                  <>
                    <Sparkles size={16} aria-hidden="true" />
                    Ideen generieren
                  </>
                )}
              </button>
            </div>
          </div>

          {datePlans && (
            <div className="bg-white dark:bg-stone-800 border border-brand/20 dark:border-brand-light/20 rounded-2xl p-5 shadow-sm animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="prose prose-sm dark:prose-invert max-w-none mb-4 text-stone-700 dark:text-stone-300">
                <Antworttext text={datePlans} />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('calendar')}
                className="w-full py-3 bg-stone-100 dark:bg-stone-700 text-stone-900 dark:text-stone-100 rounded-xl text-sm font-medium hover:bg-stone-200 dark:hover:bg-stone-600 transition-colors flex items-center justify-center gap-2"
              >
                <CalendarIcon size={18} aria-hidden="true" />
                In den Date-Kalender eintragen
              </button>
            </div>
          )}
        </div>
      )}
      {activeTab === 'calendar' && (
        <DateCalendar />
      )}
      {activeTab === 'recap' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
            <h3 className="text-lg font-medium mb-2 text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <ClipboardCheck className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
              KI Date-Rückblick
            </h3>
            <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
              Wie lief das Date? Trage bis zu 3 positive (Pros) und 3 negative (Cons) Dinge ein. Der KI-Coach fasst deine Key Learnings zusammen!
            </p>

            <div className="space-y-4">
              {allProfiles.length > 0 ? (
                <div className="relative">
                  <select
                    id="debrief-verbindung"
                    name="debrief-verbindung"
                    aria-label="Verbindung für Date-Debrief auswählen"
                    value={recapProfileId}
                    onChange={(e) => setRecapProfileId(e.target.value)}
                    className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 appearance-none"
                  >
                    <option value="">Allgemeines Date</option>
                    {allProfiles.map(profile => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name} ({profile.age})
                      </option>
                    ))}
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-stone-500">
                    <ChevronDown size={16} />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="debrief-partner" className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2 block">Mit wem warst du auf einem Date? (optional)</label>
                  <input
                    id="debrief-partner"
                    name="debrief-partner"
                    type="text"
                    value={customRecapPartner}
                    onChange={(e) => setCustomRecapPartner(e.target.value)}
                    placeholder="z.B. Name oder Erstes Treffen"
                    className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </div>
              )}

              <div className="space-y-4">
                <fieldset>
                  <legend className="block text-sm font-medium text-emerald-600 dark:text-emerald-500 mb-2">Pros (Was lief gut?)</legend>
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <input
                        id={`debrief-pro-${i + 1}`}
                        name={`debrief-pro-${i + 1}`}
                        aria-label={`Pro ${i + 1}`}
                        key={`pro-${i}`}
                        type="text"
                        placeholder={`Pro ${i + 1}`}
                        value={pros[i]}
                        onChange={(e) => {
                          const newPros = [...pros];
                          newPros[i] = e.target.value;
                          setPros(newPros);
                        }}
                        className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      />
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="block text-sm font-medium text-rose-600 dark:text-rose-500 mb-2">Cons (Was lief nicht so gut?)</legend>
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <input
                        id={`debrief-con-${i + 1}`}
                        name={`debrief-con-${i + 1}`}
                        aria-label={`Con ${i + 1}`}
                        key={`con-${i}`}
                        type="text"
                        placeholder={`Con ${i + 1}`}
                        value={cons[i]}
                        onChange={(e) => {
                          const newCons = [...cons];
                          newCons[i] = e.target.value;
                          setCons(newCons);
                        }}
                        className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                      />
                    ))}
                  </div>
                </fieldset>
              </div>

              <button
                type="button"
                onClick={handleGenerateRecap}
                disabled={(pros.every(p => !p.trim()) && cons.every(c => !c.trim())) || isGeneratingRecap}
                className="w-full py-3 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isGeneratingRecap ? (
                  <>
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    Analysiere Date...
                  </>
                ) : (
                  <>
                    <Sparkles size={16} />
                    Key Learnings erstellen
                  </>
                )}
              </button>
            </div>
          </div>

          {recapResult && (
            <div className="bg-white dark:bg-stone-800 border border-brand/20 dark:border-brand-light/20 rounded-2xl p-5 shadow-sm animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="prose prose-sm dark:prose-invert max-w-none text-stone-700 dark:text-stone-300">
                <Antworttext text={recapResult} />
              </div>
            </div>
          )}

          <VoiceJournalWidget onSave={handleVoiceSave} />

          {journalEntries.length > 0 && (
            <div className="space-y-4">
              <h3 className="text-lg font-medium text-stone-900 dark:text-stone-100 flex items-center gap-2">
                <BookOpen className="text-brand dark:text-brand-light" size={20} />
                Dein Dating-Journal
              </h3>

              <div className="space-y-4">
                {journalEntries.map(entry => {
                  const profile = allProfiles.find(p => p.id === entry.profileId);
                  const titleLabel = profile ? `Date mit ${profile.name}` : entry.partnerName ? `Date mit ${entry.partnerName}` : 'Date-Reflexion';
                  return (
                    <div key={entry.id} className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
                      <div className="flex justify-between items-start mb-3">
                        <div className="font-medium text-stone-900 dark:text-stone-100">
                          {titleLabel}
                        </div>
                        <div className="text-xs text-stone-500">
                          {formatJournalDate(entry.date)}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 mb-3">
                        {entry.pros.map((p, i) => (
                          <span key={`pro-${i}`} className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400">
                            + {p}
                          </span>
                        ))}
                        {entry.cons.map((c, i) => (
                          <span key={`con-${i}`} className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400">
                            - {c}
                          </span>
                        ))}
                      </div>

                      {entry.recap && (
                        <div className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed mb-3">
                          <Antworttext text={entry.recap} />
                        </div>
                      )}

                      {entry.preferencesExtracted && (
                        <div className="mt-3 p-3 bg-brand/5 dark:bg-brand-light/5 rounded-xl border border-brand/10">
                          <p className="text-xs font-medium text-brand dark:text-brand-light mb-1">Gelerntes Muster:</p>
                          <p className="text-sm text-stone-700 dark:text-stone-300">"{entry.preferencesExtracted}"</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      {activeTab === 'scenario' && (
        <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
          {!scenarioStarted ? (
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
                <h3 className="text-lg font-medium mb-2 text-stone-900 dark:text-stone-100 flex items-center gap-2">
                  <Theater className="text-brand dark:text-brand-light" size={20} />
                  Szenarien-Modus
                </h3>
                <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
                  Wähle ein Dating-Szenario, um mit dem KI-Coach ein interaktives Rollenspiel zu starten.
                </p>

                <div className="space-y-4">
                  <div className="relative">
                    <select
                      id="szenario-auswahl"
                      name="szenario-auswahl"
                      aria-label="Dating-Szenario auswählen"
                      value={scenario}
                      onChange={(e) => setScenario(e.target.value)}
                      className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 appearance-none"
                    >
                      <option value="erstes_date">Erstes Date im Café</option>
                      <option value="peinliches_schweigen">Peinliches Schweigen überbrücken</option>
                      <option value="flirten">Flirten & Neckisch schreiben</option>
                      <option value="ghosting">Höflich absagen (kein Ghosting)</option>
                    </select>
                    <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-stone-500">
                      <ChevronDown size={16} />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleStartScenario}
                    disabled={isScenarioLoading}
                    className="w-full py-3 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isScenarioLoading ? (
                      <>
                        <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                        Starte Rollenspiel...
                      </>
                    ) : (
                      <>
                        <Theater size={16} />
                        Rollenspiel beginnen
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-full relative">
              <div className="flex-1 overflow-y-auto p-4 space-y-4 pb-20">
                <div className="flex justify-center mb-4 sticky top-0 z-10">
                  <button
                    type="button"
                    onClick={() => {
                      scenarioSessionRef.current += 1;
                      setIsScenarioLoading(false);
                      setScenarioStarted(false);
                      setScenarioMessages([]);
                    }}
                    className="text-xs font-medium text-stone-600 dark:text-stone-300 bg-white/90 dark:bg-stone-800/90  border border-stone-200 dark:border-stone-700 px-4 py-2 rounded-full shadow-sm hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    Szenario beenden
                  </button>
                </div>
                {scenarioMessages.map((msg, idx) => (
                  <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-tr-sm'
                        : 'bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-tl-sm shadow-sm'
                    }`}>
                      {/* Siehe oben — dieselbe Stelle im Uebungsgespraech. */}
                      {msg.role === 'user'
                        ? <span className="whitespace-pre-wrap">{msg.text}</span>
                        : <Antworttext text={msg.text} />}
                    </div>
                  </div>
                ))}
                {isScenarioLoading && (
                  <div className="flex justify-start">
                    <div className="bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm">
                      <span className="flex gap-1">
                        <span className="w-1.5 h-1.5 bg-stone-300 rounded-full " style={{ animationDelay: '0ms' }}></span>
                        <span className="w-1.5 h-1.5 bg-stone-300 rounded-full " style={{ animationDelay: '150ms' }}></span>
                        <span className="w-1.5 h-1.5 bg-stone-300 rounded-full " style={{ animationDelay: '300ms' }}></span>
                      </span>
                    </div>
                  </div>
                )}
              </div>
              <div className="p-4 bg-white/95 dark:bg-stone-800/95  pb-safe border-t border-stone-100 dark:border-stone-700 absolute bottom-0 left-0 right-0">
                <div className="flex gap-2">
                  <input
                    id="szenario-antwort"
                    name="szenario-antwort"
                    aria-label="Antwort auf die Situation"
                    type="text"
                    value={scenarioInput}
                    onChange={(e) => setScenarioInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isScenarioLoading) void handleScenarioSend();
                    }}
                    placeholder="Antworte auf die Situation..."
                    className="flex-1 bg-stone-100 dark:bg-stone-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 border border-transparent dark:border-stone-700"
                  />
                  <button
                    type="button"
                    aria-label="Antwort senden"
                    onClick={handleScenarioSend}
                    disabled={!scenarioInput.trim() || isScenarioLoading}
                    className="px-4 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl disabled:opacity-50 transition-opacity flex items-center justify-center shrink-0"
                  >
                    <Send size={20} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {activeTab === 'goals' && (
        <CoachGoalTracker />
      )}
      {activeTab === 'bio' && (
        <BioOptimizerWidget />
      )}

        {activeTab === 'icebreakers' && (
          <div className="flex-1 overflow-y-auto p-6 w-full">
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-2xl mx-auto space-y-6">
              <div className="bg-white dark:bg-stone-800 p-6 rounded-3xl border border-stone-200 dark:border-stone-700 shadow-sm">
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-3 bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-2xl">
                    <Bookmark size={24} className="fill-current" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl font-medium text-stone-900 dark:text-stone-100">Gespeicherte Icebreaker</h3>
                    <p className="text-sm text-stone-500 dark:text-stone-400">Deine Sammlung für den perfekten Gesprächseinstieg.</p>
                  </div>
                </div>

                {savedIcebreakers.length === 0 ? (
                  <div className="text-center py-10 bg-stone-50 dark:bg-stone-800/50 rounded-2xl border border-dashed border-stone-200 dark:border-stone-700">
                    <MessageCircle size={32} className="mx-auto text-stone-300 dark:text-stone-600 mb-3" />
                    <p className="text-sm text-stone-500 dark:text-stone-400">Noch keine Icebreaker gespeichert.</p>
                    <p className="text-xs text-stone-400 mt-1">Speichere sie aus dem Daily Icebreaker Widget auf dem Dashboard.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {savedIcebreakers.map((text, i) => (
                      <div key={i} className="flex gap-3 p-4 bg-stone-50 dark:bg-stone-800/50 rounded-2xl border border-stone-100 dark:border-stone-700 group">
                        <p className="flex-1 text-sm text-stone-700 dark:text-stone-300 font-medium leading-relaxed">
                          "{text}"
                        </p>
                        <div className="flex flex-col gap-2 shrink-0">
                          <button
                            type="button"
                            aria-label="Icebreaker kopieren"
                            onClick={() => copyIcebreaker(text)}
                            className={`p-2 rounded-xl transition-colors ${copiedIcebreaker === text ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400' : 'bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100'}`}
                            title="Kopieren"
                          >
                            {copiedIcebreaker === text ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                          </button>
                          <button
                            type="button"
                            aria-label="Icebreaker löschen"
                            onClick={() => deleteIcebreaker(text)}
                            className="p-2 rounded-xl bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-400 hover:text-rose-500 hover:border-rose-200 dark:hover:border-rose-900/50 transition-colors"
                            title="Löschen"
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {activeTab === 'analytics' && (
        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="max-w-md mx-auto space-y-6 pb-6">
            <SentimentAnalyticsWidget />
            {/* ── ENTFERNT 14.08.2026 — <CoachInsightsWidget /> ───────────────
                Die Karte war vollstaendig erfunden. Ihr eigener Kopfkommentar
                sagte es seit dem 10.08.2026:

                  „P2-BEFUND, NICHT BEHOBEN: Dieses Widget erzeugt Daten, die
                   es nicht gibt. Angezeigte Verlaeufe, Werte und Trends sind
                   erfunden — fuer die bedienende Person aber nicht von echten
                   zu unterscheiden."

                Konkret: eine Flaechengrafik aus `mockData` (Mo–So, feste
                Zahlen), dazu „Gespraechstiefe: Hoch, +24% vs letzte Woche"
                und „Antwortzeit: 2.4h, -45m vs letzte Woche". Alles fest im
                Quelltext.

                Damals ausdruecklich stehen gelassen, weil es eine Produkt-
                entscheidung sei. Die ist am 14.08.2026 gefallen: „Fuer das
                MVP gilt: Streichen. Besser eine schlanke, voll funktions-
                faehige und ehrliche User Journey als unfertige Features."

                WIEDERVORLAGE: Gespraechstiefe und Antwortzeit sind sinnvolle
                Kennzahlen. Sie brauchen aber erhobene Daten (Zeitstempel je
                Nachricht, ausgewertet je Woche) — das ist eine Aufgabe im
                Datenmodell, keine Anzeigefrage. */}
            <DailyCheckinWidget />
            <CheckinTimelineWidget />

            <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 shadow-sm">
              <div className="flex items-center gap-2 mb-4">
                <CalendarHeart className="text-amber-500" size={20} />
                <h3 className="font-serif text-lg text-stone-900 dark:text-stone-100">Pausierte Unterhaltungen</h3>
              </div>
              {(() => {
                let pausedList: { name: string; daysAgo: number }[] = [];
                try {
                  const saved = klarStorage.getItem("klar_paused_chats");
                  if (saved) {
                    const parsed: unknown = JSON.parse(saved);
                    if (Array.isArray(parsed)) {
                      pausedList = parsed.filter((item): item is { name: string; daysAgo: number } =>
                        Boolean(item) && typeof item === 'object'
                        && typeof (item as Record<string, unknown>).name === 'string'
                        && typeof (item as Record<string, unknown>).daysAgo === 'number'
                      );
                    }
                  }
                } catch {
                  pausedList = [];
                }

                if (pausedList.length === 0) {
                  return (
                    <p className="text-xs text-stone-500 dark:text-stone-400 py-3 text-center bg-stone-50 dark:bg-stone-800/50 rounded-xl border border-stone-100 dark:border-stone-700">
                      Aktuell keine pausierten Unterhaltungen vorhanden.
                    </p>
                  );
                }

                return pausedList.map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between p-3 bg-stone-50 dark:bg-stone-800/50 rounded-xl border border-stone-100 dark:border-stone-700 mb-2 last:mb-0">
                    <div>
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">Mit {item.name} (vor {item.daysAgo} Tagen)</p>
                      <p className="text-xs text-stone-500 dark:text-stone-400">Ist das Thema noch relevant?</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setInput(`Hilf mir, das Gespräch mit ${item.name} wieder aufzunehmen. Wir haben vor ${item.daysAgo} Tagen zuletzt geschrieben.`);
                        setActiveTab('chat');
                      }}
                      className="px-3 py-1.5 bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-lg text-xs font-medium text-stone-700 dark:text-stone-300 shadow-sm hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                    >
                      Hilfe anfragen
                    </button>
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
