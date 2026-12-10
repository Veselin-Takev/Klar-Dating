import { klarStorage } from '../lib/userScopedStorage';
import { fetchDatePlans } from '../lib/datePlans';
import { authFetch } from '../lib/authFetch';
import { useState, useEffect, useRef } from "react";
import { Trophy, MessageCircle, CalendarHeart, TrendingUp, Share2, Star, ChevronDown, ChevronUp, CheckCircle, Heart } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export function SuccessDashboardWidget() {
  const [uiError, setUiError] = useState<string | null>(null);


  const [deepChats, setDeepChats] = useState(0);
  const [dateCount, setDateCount] = useState(0);
  const [successfulDates, setSuccessfulDates] = useState(0);
  const [checklistXp, setChecklistXp] = useState(0);

  const [justAchievedDate, setJustAchievedDate] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const prevDateCount = useRef<number | null>(null);
  const achievedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let isInitialLoad = true;
    let cancelled = false;

    const updateStats = () => {
      // Planned dates are server-authoritative; do not read calendar state from browser storage.
      fetchDatePlans().then(plans => {
        if (cancelled) return;
        const nextDates = plans.length;
        setDateCount(nextDates);
        if (!isInitialLoad && prevDateCount.current !== null && nextDates > prevDateCount.current) {
          setJustAchievedDate(true);
          if (achievedTimerRef.current) clearTimeout(achievedTimerRef.current);
          achievedTimerRef.current = setTimeout(() => {
            if (!cancelled) setJustAchievedDate(false);
          }, 3000);
        }
        prevDateCount.current = nextDates;
        isInitialLoad = false;
      }).catch(() => {
        if (!cancelled) setUiError('Kalenderdaten konnten nicht geladen werden.');
      });

      // Check successful dates
      const savedHistory = klarStorage.getItem('klar_date_history');
      let successful = 0;
      if (savedHistory) {
        try {
          const parsed: unknown = JSON.parse(savedHistory);
          const historyList = Array.isArray(parsed) ? parsed.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object' && !Array.isArray(entry)) : [];
          successful = historyList.filter(entry => Boolean(entry.rating || entry.note)).length;
        } catch (e) { console.warn(e); setUiError("Fehler beim Laden/Verarbeiten der Daten."); }
      }

      // Check interactions for deep chats
      const savedInteractions = klarStorage.getItem('klar_interactions');
      let interactionsCount = 0;
      if (savedInteractions) {
        try {
          const parsedInteractions: unknown = JSON.parse(savedInteractions);
          if (parsedInteractions && typeof parsedInteractions === 'object' && !Array.isArray(parsedInteractions)) {
            interactionsCount = Object.keys(parsedInteractions as Record<string, unknown>).length;
          }
        } catch (e) { console.warn(e); setUiError("Fehler beim Laden/Verarbeiten der Daten."); }
      }

      // Date-prep checklist is server-authoritative. Do not read browser storage.
      void authFetch('/api/checklists/date_prep').then(async response => {
        if (cancelled || !response.ok) return;
        const data = await response.json();
        if (cancelled) return;
        const checklist = data?.checklist;
        if (checklist && typeof checklist === 'object' && !Array.isArray(checklist)) {
          const completed = Object.values(checklist as Record<string, unknown>).filter(value => value === true).length;
          setChecklistXp(completed * 5);
        }
      }).catch(() => { /* Dashboard metrics degrade without affecting the checklist. */ });

      setDeepChats(interactionsCount);
      setSuccessfulDates(successful);
    };

    void updateStats();

    window.addEventListener('storage', updateStats);
    window.addEventListener('klar_interaction_updated', updateStats);
    return () => {
      mountedRef.current = false;
      cancelled = true;
      if (achievedTimerRef.current) clearTimeout(achievedTimerRef.current);
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
      window.removeEventListener('storage', updateStats);
      window.removeEventListener('klar_interaction_updated', updateStats);
    };
  }, []);

  const conversionRate = deepChats > 0 ? Math.round((dateCount / deepChats) * 100) : 0;

  // Calculate Level and XP
  const currentLevelXp = (deepChats * 10) + (dateCount * 50) + (successfulDates * 100) + checklistXp;
  const currentLevel = Math.floor(currentLevelXp / 200) + 1;
  const nextLevelXp = currentLevel * 200;
  const progressPercentage = Math.min(100, Math.max(0, ((currentLevelXp % 200) / 200) * 100));

  const milestones = [
    {
      id: 1,
      title: "Gesprächig",
      description: "5 Gespräche in die Tiefe",
      icon: MessageCircle,
      isActive: deepChats >= 5,
      color: "text-blue-500",
      bgColor: "bg-blue-50 dark:bg-blue-900/20"
    },
    {
      id: 2,
      title: "Es knistert",
      description: "Erstes Date vereinbart",
      icon: CalendarHeart,
      isActive: dateCount > 0,
      color: "text-pink-500",
      bgColor: "bg-pink-50 dark:bg-pink-900/20"
    },
    {
      id: 3,
      title: "Beziehungsziel",
      description: "Erfolgreiches Treffen",
      icon: Heart,
      isActive: successfulDates > 0,
      color: "text-brand dark:text-brand-light",
      bgColor: "bg-brand/10 dark:bg-brand-light/10"
    }
  ];


  const handleShare = async () => {
    const summary = `Klar Erfolgs-Übersicht: Level ${currentLevel} (${currentLevelXp} XP) · ${deepChats} Gespräche · ${dateCount} Dates · ${successfulDates} erfolgreiche Treffen`;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'Mein Klar Erfolgs-Dashboard', text: summary });
        if (mountedRef.current) setShareStatus('Erfolge geteilt');
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
        if (mountedRef.current) setShareStatus('In Zwischenablage kopiert');
      } else {
        if (mountedRef.current) setShareStatus('Teilen auf diesem Gerät nicht unterstützt');
      }
    } catch {
      // User dismissed share dialog or clipboard unavailable
    } finally {
      if (mountedRef.current) {
        if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
        shareTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setShareStatus(null);
        }, 2500);
      }
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-4 shadow-sm h-full flex flex-col justify-center">
      {uiError && <div role="alert" className="p-3 mb-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 rounded-xl border border-red-200 dark:border-red-900">{uiError}</div>}

      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Trophy size={16} className="text-yellow-500" aria-hidden="true" />
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">Dein Erfolgs-Dashboard</h3>
        </div>
        <button
          type="button"
          onClick={() => void handleShare()}
          className="text-stone-400 hover:text-brand dark:hover:text-brand-light transition-colors cursor-pointer"
          title="Erfolge teilen"
          aria-label="Erfolge teilen"
        >
          <Share2 size={16} aria-hidden="true" />
        </button>
      </div>
      {shareStatus && (
        <p role="status" aria-live="polite" className="text-xs text-brand dark:text-brand-light mb-2">
          {shareStatus}
        </p>
      )}

      <div className="mb-4 bg-stone-50 dark:bg-stone-800/50 p-3 rounded-xl border border-stone-100 dark:border-stone-700">
        <div className="flex justify-between items-center mb-2">
          <div className="flex items-center gap-1.5">
            <Star size={14} className="text-yellow-500 fill-yellow-500" />
            <span className="text-xs font-bold text-stone-900 dark:text-stone-100">Level {currentLevel}</span>
          </div>
          <span className="text-[10px] font-medium text-stone-500">{currentLevelXp} / {nextLevelXp} XP</span>
        </div>
        <div className="h-1.5 w-full bg-stone-200 dark:bg-stone-700 rounded-full overflow-hidden">
          <motion.div
            className="h-full bg-gradient-to-r from-yellow-400 to-yellow-500"
            initial={{ width: 0 }}
            animate={{ width: `${progressPercentage}%` }}
            transition={{ duration: 1, ease: "easeOut" }}
          />
        </div>
        <p className="text-[10px] text-stone-500 mt-2 text-center">
          +10 XP/Gespräch • +50 XP/Date • +100 XP/Erfolg
        </p>
      </div>

      <div className="flex justify-between items-end gap-2 mb-4">

                <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center shrink-0">
              <MessageCircle size={14} className="text-blue-500" />
            </div>
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400 font-medium">Gespräche in die Tiefe</p>
              <p className="text-lg font-bold text-stone-900 dark:text-stone-100 leading-none mt-0.5">{deepChats}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <motion.div
              className="w-8 h-8 rounded-full bg-pink-50 dark:bg-pink-900/20 flex items-center justify-center shrink-0"
              animate={justAchievedDate ? { scale: [1, 1.2, 1], rotate: [0, -10, 10, -10, 0] } : {}}
              transition={{ duration: 0.5 }}
            >
              <CalendarHeart size={14} className="text-pink-500" />
            </motion.div>
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400 font-medium">Dates vereinbart</p>
              <motion.p
                className="text-lg font-bold text-stone-900 dark:text-stone-100 leading-none mt-0.5"
                animate={justAchievedDate ? { scale: [1, 1.3, 1] } : {}}
                transition={{ duration: 0.5 }}
              >
                {dateCount}
              </motion.p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-green-50 dark:bg-green-900/20 flex items-center justify-center shrink-0">
              <CheckCircle size={14} className="text-green-500" />
            </div>
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400 font-medium">Erfolgreiche Treffen</p>
              <p className="text-lg font-bold text-stone-900 dark:text-stone-100 leading-none mt-0.5">{successfulDates}</p>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end text-right bg-stone-50 dark:bg-stone-800/50 p-2.5 rounded-xl border border-stone-100 dark:border-stone-700">
          <div className="flex items-center gap-1 text-emerald-500 mb-0.5">
            <TrendingUp size={14} />
            <span className="text-sm font-bold">{conversionRate}%</span>
          </div>
          <p className="text-[10px] text-stone-500 dark:text-stone-400 uppercase tracking-wider font-medium max-w-[70px]">Erfolgs-Quote</p>
        </div>
      </div>

      <div className="border-t border-stone-100 dark:border-stone-700 pt-3">
        <button
          type="button"
          aria-expanded={showTimeline}
          onClick={() => setShowTimeline(!showTimeline)}
          className="w-full flex items-center justify-between text-xs font-medium text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 transition-colors"
        >
          <span>Beziehungs-Zeitstrahl ansehen</span>
          {showTimeline ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        <AnimatePresence>
          {showTimeline && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="pt-4 space-y-4 relative">
                <div className="absolute left-3.5 top-6 bottom-4 w-0.5 bg-stone-200 dark:bg-stone-700 z-0"></div>
                {milestones.map((step) => {
                  const Icon = step.icon;
                  return (
                    <div key={step.id} className="relative z-10 flex gap-3">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 border-2 ${
                        step.isActive
                          ? 'border-white dark:border-stone-900 ' + step.bgColor
                          : 'border-white dark:border-stone-900 bg-stone-100 dark:bg-stone-800'
                      }`}>
                        {step.isActive ? (
                          <CheckCircle size={14} className={step.color} />
                        ) : (
                          <Icon size={12} className="text-stone-400" />
                        )}
                      </div>
                      <div className={`pt-1 ${step.isActive ? 'opacity-100' : 'opacity-50'}`}>
                        <h4 className={`text-xs font-bold ${step.isActive ? 'text-stone-900 dark:text-stone-100' : 'text-stone-500'}`}>
                          {step.title}
                        </h4>
                        <p className="text-[10px] text-stone-500 mt-0.5">{step.description}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
