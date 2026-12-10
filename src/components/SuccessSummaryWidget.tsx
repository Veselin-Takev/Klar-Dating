import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect } from "react";
import { CheckCircle2, Trophy } from "lucide-react";
import { motion } from "motion/react";
import { erreichte } from "../lib/meilensteine";
import { leseRohdaten } from "./Meilensteine";

interface SuccessSummarySnapshot {
  totalTasks: number;
  totalMilestones: number;
  uiError: string | null;
}

function readSuccessSummary(): SuccessSummarySnapshot {
  try {
    const raw = klarStorage.getItem('klar_wheel_completed_tasks');
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const totalTasks = Array.isArray(parsed) ? parsed.length : 0;
    const totalMilestones = erreichte(leseRohdaten()).length;
    return { totalTasks, totalMilestones, uiError: null };
  } catch (e) {
    console.warn(e);
    return {
      totalTasks: 0,
      totalMilestones: 0,
      uiError: "Fehler beim Laden/Verarbeiten der Daten.",
    };
  }
}

export function SuccessSummaryWidget() {
  const [{ totalTasks, totalMilestones, uiError }, setSummary] = useState<SuccessSummarySnapshot>(readSuccessSummary);

  useEffect(() => {
    const refresh = () => setSummary(readSuccessSummary());
    window.addEventListener('wheelTaskCompleted', refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);

    return () => {
      window.removeEventListener('wheelTaskCompleted', refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-2xl p-4 mb-6 shadow-sm flex items-center justify-between"
    >
      {uiError && <div className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="flex-1 border-r border-stone-100 dark:border-stone-700 px-2">
        <div className="flex items-center gap-1.5 mb-1 justify-center">
          <CheckCircle2 size={14} className="text-green-500" />
          <span className="text-[10px] font-semibold text-stone-500 uppercase tracking-wider">Aufgaben</span>
        </div>
        <div className="text-2xl font-bold text-stone-900 dark:text-stone-100 text-center">
          {totalTasks}
        </div>
      </div>

      <div className="flex-1 px-2">
        <div className="flex items-center gap-1.5 mb-1 justify-center">
          <Trophy size={14} className="text-amber-500" />
          <span className="text-[10px] font-semibold text-stone-500 uppercase tracking-wider">Meilensteine</span>
        </div>
        <div className="text-2xl font-bold text-stone-900 dark:text-stone-100 text-center">
          {totalMilestones}
        </div>
      </div>
    </motion.div>
  );
}
