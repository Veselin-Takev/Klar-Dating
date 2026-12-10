import { klarStorage } from '../lib/userScopedStorage';
import { getIsoWeekId, getPreviousIsoWeekId } from '../lib/isoWeek';
import { useState, useEffect, useMemo, useRef } from "react";
import { Target, CheckCircle2, Circle, Flame, Award, TrendingUp, Trophy } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useAuth } from '../lib/AuthContext';

interface Goal {
  id: string;
  title: string;
  completed: boolean;
}

const DEFAULT_GOALS: Goal[] = [
  { id: "1", title: "Eine neue Konversation proaktiv starten", completed: false },
  { id: "2", title: "Jemandem eine Nachricht schreiben, der nicht mein 100% Typ ist", completed: false },
  { id: "3", title: "Einmal 'Nein' sagen ohne Schuldgefühle", completed: false },
];


function parseGoals(value: unknown): Goal[] {
  if (!Array.isArray(value)) return DEFAULT_GOALS.map(g => ({ ...g }));
  const valid = value
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
    .filter(item => typeof item.id === 'string' && typeof item.title === 'string')
    .map(item => ({
      id: item.id as string,
      title: item.title as string,
      completed: Boolean(item.completed),
    }));
  return valid.length > 0 ? valid : DEFAULT_GOALS.map(g => ({ ...g }));
}

export interface CoachGoalsSnapshot {
  weekId: string;
  goals: Goal[];
  streak: number;
  badges: number;
  rolledOver: boolean;
}

export function resolveCoachGoalsSnapshot(
  savedData: string | null,
  now: Date = new Date(),
): CoachGoalsSnapshot {
  const weekId = getIsoWeekId(now);
  if (!savedData) {
    return { weekId, goals: DEFAULT_GOALS.map(g => ({ ...g })), streak: 0, badges: 0, rolledOver: false };
  }
  try {
    const parsed: unknown = JSON.parse(savedData);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { weekId, goals: DEFAULT_GOALS.map(g => ({ ...g })), streak: 0, badges: 0, rolledOver: false };
    }
    const obj = parsed as Record<string, unknown>;
    let streak = typeof obj.streak === 'number' && Number.isFinite(obj.streak) ? Math.max(0, Math.floor(obj.streak)) : 0;
    const badges = typeof obj.badges === 'number' && Number.isFinite(obj.badges) ? Math.max(0, Math.floor(obj.badges)) : 0;

    if (obj.currentWeekId === weekId) {
      return { weekId, goals: parseGoals(obj.goals), streak, badges, rolledOver: false };
    }

    const prevWeekId = getPreviousIsoWeekId(now);
    const prevGoals = Array.isArray(obj.goals) ? parseGoals(obj.goals) : [];
    const completedPreviousWeek = prevGoals.length > 0 && prevGoals.every(g => g.completed);
    const isConsecutiveWeek = obj.currentWeekId === prevWeekId;
    if (!completedPreviousWeek || !isConsecutiveWeek) {
      streak = 0;
    }
    const resetGoals = DEFAULT_GOALS.map(g => ({ ...g }));
    return { weekId, goals: resetGoals, streak, badges, rolledOver: true };
  } catch {
    return { weekId, goals: DEFAULT_GOALS.map(g => ({ ...g })), streak: 0, badges: 0, rolledOver: false };
  }
}

export function CoachGoalTracker() {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const [localSnapshot, setLocalSnapshot] = useState<{ uid: string | null; snapshot: CoachGoalsSnapshot } | null>(null);
  const [celebrationUid, setCelebrationUid] = useState<string | null | undefined>(undefined);
  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const sync = () => {
      setLocalSnapshot(null);
      setStorageTick(prev => prev + 1);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [activeUid, authLoading]);

  const storedSnapshot = useMemo<CoachGoalsSnapshot>(() => {
    if (authLoading || !activeUid) {
      return resolveCoachGoalsSnapshot(null);
    }
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return resolveCoachGoalsSnapshot(klarStorage.getItem("klar_coach_goals"));
  }, [activeUid, authLoading, storageTick]);

  const snapshot = localSnapshot && localSnapshot.uid === activeUid ? localSnapshot.snapshot : storedSnapshot;

  useEffect(() => {
    if (authLoading || !activeUid || !storedSnapshot.rolledOver) return;
    klarStorage.setItem("klar_coach_goals", JSON.stringify({
      currentWeekId: storedSnapshot.weekId,
      goals: storedSnapshot.goals,
      streak: storedSnapshot.streak,
      badges: storedSnapshot.badges,
    }));
  }, [activeUid, authLoading, storedSnapshot]);

  useEffect(() => {
    return () => {
      if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
    };
  }, []);

  const { weekId: currentWeekId, goals, streak, badges: totalBadges } = snapshot;
  const showCelebration = celebrationUid !== undefined && celebrationUid === activeUid;

  const saveState = (newGoals: Goal[], newStreak = streak, newBadges = totalBadges) => {
    const nextSnapshot: CoachGoalsSnapshot = {
      weekId: currentWeekId,
      goals: newGoals,
      streak: newStreak,
      badges: newBadges,
      rolledOver: false,
    };
    setLocalSnapshot({ uid: activeUid, snapshot: nextSnapshot });
    if (!authLoading && activeUid) {
      klarStorage.setItem("klar_coach_goals", JSON.stringify({
        currentWeekId,
        goals: newGoals,
        streak: newStreak,
        badges: newBadges
      }));
      setStorageTick(prev => prev + 1);
    }
  };

  const toggleGoal = (id: string) => {
    const allCompletedBefore = goals.length > 0 && goals.every(g => g.completed);
    const newGoals = goals.map(g => g.id === id ? { ...g, completed: !g.completed } : g);
    const allCompletedNow = newGoals.length > 0 && newGoals.every(g => g.completed);

    let newStreak = streak;
    let newBadges = totalBadges;

    if (allCompletedNow && !allCompletedBefore) {
      setCelebrationUid(activeUid);
      newStreak += 1;
      newBadges += 1;
      if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
      celebrationTimerRef.current = setTimeout(() => setCelebrationUid(undefined), 3000);
    } else if (!allCompletedNow && allCompletedBefore) {
      setCelebrationUid(undefined);
      if (celebrationTimerRef.current) {
        clearTimeout(celebrationTimerRef.current);
        celebrationTimerRef.current = null;
      }
      newStreak = Math.max(0, newStreak - 1);
      newBadges = Math.max(0, newBadges - 1);
    }

    saveState(newGoals, newStreak, newBadges);
  };

  const completedCount = goals.filter(g => g.completed).length;
  const progress = goals.length > 0 ? (completedCount / goals.length) * 100 : 0;

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6 relative">
      <AnimatePresence>
        {showCelebration && (
          <motion.div
            key="celebration"
            initial={{ opacity: 0, scale: 0.8, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.1, y: -20 }}
            className="absolute top-10 left-1/2 -translate-x-1/2 z-50 bg-white dark:bg-stone-800 border-2 border-amber-400 rounded-2xl p-4 shadow-md flex items-center gap-3"
          >
            <div className="w-12 h-12 bg-amber-100 dark:bg-amber-900/30 rounded-full flex items-center justify-center">
              <Trophy size={24} className="text-amber-500" aria-hidden="true" />
            </div>
            <div>
              <h4 className="font-bold text-stone-900 dark:text-stone-100">Wochenziel erreicht!</h4>
              <p className="text-xs text-stone-500 dark:text-stone-400">Neues Badge erhalten + Streak erhöht.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm">
        <h3 className="text-lg font-medium mb-1 text-stone-900 dark:text-stone-100 flex items-center gap-2">
          <Target className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
          Wöchentliche Meilensteine
        </h3>
        <p className="text-sm text-stone-500 dark:text-stone-400 mb-6">
          Kleine Schritte für ein gesünderes Dating-Leben. Verfolge deine wöchentlichen Ziele.
        </p>

        <div className="flex items-center gap-4 mb-6">
          <div className="flex-1 bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-orange-100 dark:bg-orange-900/30 flex items-center justify-center">
              <Flame size={20} className="text-orange-500" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs text-stone-500 font-medium">Wochen-Streak</div>
              <div className="text-lg font-bold text-stone-900 dark:text-stone-100">{streak}</div>
            </div>
          </div>

          <div className="flex-1 bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-violet-100 dark:bg-violet-900/30 flex items-center justify-center">
              <Award size={20} className="text-violet-500" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs text-stone-500 font-medium">Erfolgs-Badges</div>
              <div className="text-lg font-bold text-stone-900 dark:text-stone-100">{totalBadges}</div>
            </div>
          </div>
        </div>

        <div className="mb-4">
          <div className="flex justify-between text-xs font-medium mb-2">
            <span className="text-stone-700 dark:text-stone-300">Fortschritt (Woche)</span>
            <span className="text-brand dark:text-brand-light">{completedCount} / {goals.length}</span>
          </div>
          <div className="h-2.5 w-full bg-stone-100 dark:bg-stone-700 rounded-full overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.5, ease: "easeOut" }}
              className="h-full bg-brand dark:bg-brand-light rounded-full"
            />
          </div>
        </div>

        <div className="space-y-3 mt-6">
          {goals.map(goal => (
            <motion.button
              type="button"
              aria-pressed={goal.completed}
              key={goal.id}
              whileTap={{ scale: 0.98 }}
              onClick={() => toggleGoal(goal.id)}
              className={`w-full text-left p-4 rounded-xl border flex items-center gap-3 cursor-pointer transition-colors ${
                goal.completed
                  ? 'bg-brand/5 dark:bg-brand-light/5 border-brand/20 dark:border-brand-light/20'
                  : 'bg-stone-50 dark:bg-stone-800/50 border-stone-100 dark:border-stone-700 hover:border-stone-200 dark:hover:border-stone-700'
              }`}
            >
              <div className={`shrink-0 ${goal.completed ? 'text-brand dark:text-brand-light' : 'text-stone-300 dark:text-stone-600'}`}>
                {goal.completed ? <CheckCircle2 size={24} aria-hidden="true" /> : <Circle size={24} aria-hidden="true" />}
              </div>
              <span className={`text-sm font-medium ${
                goal.completed
                  ? 'text-stone-400 line-through'
                  : 'text-stone-700 dark:text-stone-200'
              }`}>
                {goal.title}
              </span>
            </motion.button>
          ))}
        </div>
      </div>

      <div className="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-900/10 dark:to-indigo-900/10 border border-blue-100 dark:border-blue-900/30 rounded-2xl p-5 shadow-sm">
        <h4 className="text-sm font-semibold text-blue-900 dark:text-blue-100 flex items-center gap-2 mb-2">
          <TrendingUp size={16} className="text-blue-500" aria-hidden="true" />
          Coach Tipp
        </h4>
        <p className="text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
          Setze dir kleine, erreichbare Ziele statt unrealistischer Erwartungen. Ein proaktiver Start in ein Gespräch kann dir oft mehr Selbstvertrauen geben, als darauf zu warten, angeschrieben zu werden.
        </p>
      </div>
    </div>
  );
}
