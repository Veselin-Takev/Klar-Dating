import { klarStorage } from '../lib/userScopedStorage';
import { useState } from "react";
import { Sparkles, Calendar, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import { melde } from "../lib/fehler";

function parseDate(d: string): Date {
  if (!d) return new Date("");
  const parts = d.split('.');
  if (parts.length === 3) {
    return new Date(parseInt(parts[2] || "", 10), parseInt(parts[1] || "", 10) - 1, parseInt(parts[0] || "", 10));
  }
  return new Date(d);
}

function loadDateMoodStreak(): { streak: number; hasLoggedToday: boolean } {
  const saved = klarStorage.getItem("klar_date_reflections");
  if (!saved) return { streak: 0, hasLoggedToday: false };
  try {
    const parsed: unknown = JSON.parse(saved);
    const reflections = Array.isArray(parsed)
      ? parsed.filter((value): value is { date: string } =>
          !!value && typeof value === 'object' && !Array.isArray(value) && typeof (value as Record<string, unknown>).date === 'string')
      : [];
    if (reflections.length === 0) return { streak: 0, hasLoggedToday: false };

    const uniqueDayTimestamps = Array.from(new Set(
      reflections
        .map((r) => parseDate(r.date))
        .filter((d) => !Number.isNaN(d.getTime()))
        .map((d) => {
          d.setHours(0, 0, 0, 0);
          return d.getTime();
        })
    )).sort((a, b) => b - a);

    if (uniqueDayTimestamps.length === 0) return { streak: 0, hasLoggedToday: false };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const firstDayMs = uniqueDayTimestamps[0]!;
    const hasLoggedToday = firstDayMs === today.getTime();
    if (!hasLoggedToday && firstDayMs !== yesterday.getTime()) {
      return { streak: 0, hasLoggedToday: false };
    }

    let currentStreak = 0;
    const expectedDate = new Date(firstDayMs);
    for (const dayMs of uniqueDayTimestamps) {
      if (dayMs === expectedDate.getTime()) {
        currentStreak++;
        expectedDate.setDate(expectedDate.getDate() - 1);
      } else {
        break;
      }
    }

    return { streak: currentStreak, hasLoggedToday };
  } catch (e) {
    melde("DateMoodStreakWidget", e);
    return { streak: 0, hasLoggedToday: false };
  }
}

export function DateMoodStreakWidget() {
  const [{ streak, hasLoggedToday }] = useState(loadDateMoodStreak);

  return (
    <div className="bg-gradient-to-br from-indigo-500 to-purple-600 dark:from-indigo-600 dark:to-purple-800 rounded-3xl p-6 shadow-sm h-full flex flex-col justify-center items-center text-center relative z-10 overflow-hidden text-white">
      <div className="absolute top-0 right-0 p-4 opacity-10">
        <Sparkles size={64} />
      </div>

      <h3 className="font-semibold text-indigo-100 flex items-center gap-2 mb-2">
        <Calendar size={18} />
        Reflexions-Streak
      </h3>

      <div className="flex items-end justify-center gap-2 my-2">
        <motion.span
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", bounce: 0.5 }}
          className="text-5xl font-black tracking-tight"
        >
          {streak}
        </motion.span>
        <span className="text-lg font-medium text-indigo-200 mb-1">
          {streak === 1 ? 'Tag' : 'Tage'}
        </span>
      </div>

      <p className="text-sm font-medium text-indigo-100/90 mt-2 px-2">
        {hasLoggedToday
          ? "Du hast dein Date heute bereits reflektiert. Weiter so!"
          : "Reflektiere heute ein Date, um deinen Streak zu erhöhen."}
      </p>

      {streak > 1 && (
        <div className="mt-4 bg-white/20  border border-white/30 px-3 py-1.5 rounded-full flex items-center gap-1.5">
          <TrendingUp size={14} className="text-white" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">On Fire!</span>
        </div>
      )}
    </div>
  );
}
