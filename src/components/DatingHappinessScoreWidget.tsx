import { klarStorage } from '../lib/userScopedStorage';
import { useState } from "react";
import { HeartPulse, TrendingUp, Sparkles, AlertCircle } from "lucide-react";
import { motion } from "motion/react";

interface DateHistoryEntry {
  date: string;
  rating?: number;
}

interface Reflection {
  date: string;
}

interface MoodEntry {
  date: string;
  mood: number;
  emoji?: string;
}

function parseFlexibleDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  const deMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed);
  if (deMatch) {
    const day = parseInt(deMatch[1]!, 10);
    const month = parseInt(deMatch[2]!, 10) - 1;
    const year = parseInt(deMatch[3]!, 10);
    const parsed = new Date(year, month, day);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function readStoredArray<T>(key: string): T[] {
  const raw = klarStorage.getItem(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function computeHappinessSnapshot() {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);

  const history = readStoredArray<DateHistoryEntry>("klar_date_history");
  const reflections = readStoredArray<Reflection>("klar_date_reflections");
  const moods = readStoredArray<MoodEntry>("klar_mood_history");

  const inRange = (dateValue: unknown, min: Date, max?: Date) => {
    const parsed = parseFlexibleDate(dateValue);
    if (!parsed) return false;
    return parsed >= min && (!max || parsed < max);
  };

  const currentHistory = history.filter(h => h && inRange(h.date, thirtyDaysAgo));
  const currentReflections = reflections.filter(r => r && inRange(r.date, thirtyDaysAgo));
  const currentMoods = moods.filter(m => m && inRange(m.date, thirtyDaysAgo));

  const prevHistory = history.filter(h => h && inRange(h.date, sixtyDaysAgo, thirtyDaysAgo));
  const prevReflections = reflections.filter(r => r && inRange(r.date, sixtyDaysAgo, thirtyDaysAgo));
  const prevMoods = moods.filter(m => m && inRange(m.date, sixtyDaysAgo, thirtyDaysAgo));

  const computePeriodScore = (
    periodHistory: DateHistoryEntry[],
    periodReflections: Reflection[],
    periodMoods: MoodEntry[],
  ) => {
    let periodScore = 50;

    if (periodHistory.length > 0) {
      let ratingSum = 0;
      let ratingCount = 0;
      periodHistory.forEach(h => {
        if (typeof h.rating === "number" && Number.isFinite(h.rating)) {
          ratingSum += h.rating;
          ratingCount++;
        }
      });
      if (ratingCount > 0) {
        const avgRating = ratingSum / ratingCount;
        periodScore += (avgRating - 3) * 15;
      }
    }

    if (periodMoods.length > 0) {
      let moodSum = 0;
      let moodCount = 0;
      periodMoods.forEach(m => {
        if (typeof m.mood === "number" && Number.isFinite(m.mood)) {
          moodSum += m.mood;
          moodCount++;
        }
      });
      if (moodCount > 0) {
        const avgMood = moodSum / moodCount;
        periodScore += (avgMood - 3) * 7.5;
      }
    }

    const reflectionBonus = Math.min(periodReflections.length * 5, 20);
    periodScore += reflectionBonus;

    return Math.max(0, Math.min(100, Math.round(periodScore)));
  };

  const currentScore = computePeriodScore(currentHistory, currentReflections, currentMoods);
  const previousScore = computePeriodScore(prevHistory, prevReflections, prevMoods);

  let posDates = 0;
  currentHistory.forEach(h => {
    if (typeof h.rating === "number" && h.rating >= 4) posDates++;
  });

  return {
    score: currentScore,
    trend: currentScore - previousScore,
    details: {
      positiveDates: posDates,
      totalDates: currentHistory.length,
      reflections: currentReflections.length,
    },
  };
}

export function DatingHappinessScoreWidget() {
  const [uiError] = useState<string | null>(null);
  const [snapshot] = useState(computeHappinessSnapshot);
  const { score, trend, details } = snapshot;

  // Determine color and message based on score
  let colorClass = "text-emerald-500";
  let bgClass = "bg-emerald-50 dark:bg-emerald-500/10";
  let borderClass = "border-emerald-200 dark:border-emerald-800/50";
  let message = "Dein Dating-Leben blüht auf! Mach weiter so.";

  if (score < 40) {
    colorClass = "text-rose-500";
    bgClass = "bg-rose-50 dark:bg-rose-500/10";
    borderClass = "border-rose-200 dark:border-rose-800/50";
    message = "Dating kann anstrengend sein. Gönn dir bei Bedarf eine Pause.";
  } else if (score < 70) {
    colorClass = "text-amber-500";
    bgClass = "bg-amber-50 dark:bg-amber-500/10";
    borderClass = "border-amber-200 dark:border-amber-800/50";
    message = "Solide Erfahrungen. Bleib achtsam und reflektiere weiter.";
  }

  // Calculate SVG circle properties
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (score / 100) * circumference;

  return (
    <div className={`bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full flex flex-col relative overflow-hidden`}>
      {uiError && <div className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="flex justify-between items-start mb-6">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <HeartPulse className={colorClass} size={20} />
            Dating-Glück-Score
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 flex items-center gap-1">
            Letzte 30 Tage
            {trend !== 0 && (
              <span className={`flex items-center ${trend > 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {trend > 0 ? <TrendingUp size={12} className="ml-1 mr-0.5" /> : null}
                {trend > 0 ? '+' : ''}{trend}
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center">
        <div className="relative w-32 h-32 flex items-center justify-center mb-6">
          {/* Background Circle */}
          <svg className="w-full h-full transform -rotate-90 absolute inset-0">
            <circle
              cx="64"
              cy="64"
              r={radius}
              stroke="currentColor"
              strokeWidth="8"
              fill="transparent"
              className="text-stone-100 dark:text-stone-800"
            />
            {/* Progress Circle */}
            <motion.circle
              initial={{ strokeDashoffset: circumference }}
              animate={{ strokeDashoffset }}
              transition={{ duration: 1.5, ease: "easeOut" }}
              cx="64"
              cy="64"
              r={radius}
              stroke="currentColor"
              strokeWidth="8"
              fill="transparent"
              strokeDasharray={circumference}
              strokeLinecap="round"
              className={colorClass}
            />
          </svg>

          <div className="flex flex-col items-center z-10">
            <span className={`text-4xl font-serif font-medium ${colorClass}`}>
              {score}
            </span>
            <span className="text-[10px] uppercase font-bold tracking-wider text-stone-400 mt-1">
              Punkte
            </span>
          </div>
        </div>

        <div className={`w-full p-4 rounded-2xl ${bgClass} ${borderClass} border flex items-start gap-3 mb-4`}>
          {score >= 70 ? <Sparkles className={colorClass} size={18} /> : <AlertCircle className={colorClass} size={18} />}
          <p className={`text-sm text-stone-800 dark:text-stone-200 leading-snug`}>
            {message}
          </p>
        </div>

        <div className="w-full grid grid-cols-2 gap-3 mt-auto">
          <div className="bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700 flex flex-col items-center justify-center text-center">
            <span className="text-xl font-medium text-stone-900 dark:text-stone-100">{details.positiveDates}</span>
            <span className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mt-1">Gute Dates</span>
          </div>
          <div className="bg-stone-50 dark:bg-stone-800/50 rounded-xl p-3 border border-stone-100 dark:border-stone-700 flex flex-col items-center justify-center text-center">
            <span className="text-xl font-medium text-stone-900 dark:text-stone-100">{details.reflections}</span>
            <span className="text-[10px] text-stone-500 uppercase tracking-wider font-semibold mt-1">Reflexionen</span>
          </div>
        </div>
      </div>
    </div>
  );
}
