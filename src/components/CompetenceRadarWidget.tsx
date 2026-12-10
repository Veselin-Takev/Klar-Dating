import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect } from "react";
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip } from "recharts";
import { Target } from "lucide-react";
import { motion } from "motion/react";
import { melde } from "../lib/fehler";

type Competence = {
  subject: string;
  A: number;
};

const DEFAULT_COMPETENCIES: Competence[] = [
  { subject: 'Authentizität', A: 50 },
  { subject: 'Kommunikation', A: 50 },
  { subject: 'Grenzsetzung', A: 50 },
  { subject: 'Emotionale Offenheit', A: 50 }
];

function readDatingHistory(): unknown[] {
  const savedDates = klarStorage.getItem('klar_dating_history');
  if (!savedDates) return [];
  try {
    const parsed: unknown = JSON.parse(savedDates);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function sanitizeCompetencies(raw: unknown): Competence[] {
  if (!Array.isArray(raw)) return [];
  const valid: Competence[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const subject = typeof rec.subject === "string" ? rec.subject.trim() : "";
    const score = typeof rec.A === "number" ? rec.A : Number(rec.A);
    if (!subject || !Number.isFinite(score)) continue;
    valid.push({ subject, A: Math.min(100, Math.max(0, score)) });
  }
  return valid;
}

async function fetchCompetencies(dates: unknown[]): Promise<Competence[] | null> {
  const res = await fetch("/api/competence-radar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dates: dates.slice(-10) })
  });
  if (!res.ok) return null;
  const text = await res.text();
  const json: unknown = text ? JSON.parse(text) : {};
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const parsed = sanitizeCompetencies((json as Record<string, unknown>).competencies);
  return parsed.length > 0 ? parsed : null;
}

export function CompetenceRadarWidget() {
  const [initialDates] = useState<unknown[]>(readDatingHistory);
  const [data, setData] = useState<Competence[]>(() =>
    initialDates.length === 0 ? DEFAULT_COMPETENCIES : []
  );
  const [isLoading, setIsLoading] = useState(() => initialDates.length > 0);

  useEffect(() => {
    if (initialDates.length === 0) return;
    let active = true;
    void fetchCompetencies(initialDates)
      .then((competencies) => {
        if (!active) return;
        setData(competencies ?? DEFAULT_COMPETENCIES);
      })
      .catch((e) => {
        melde("CompetenceRadarWidget", e);
        if (active) setData(DEFAULT_COMPETENCIES);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialDates]);

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-5 shadow-sm h-full flex flex-col">
      <div className="flex items-center gap-2 mb-2">
        <div className="bg-emerald-50 dark:bg-emerald-900/30 p-2 rounded-xl text-emerald-500">
          <Target size={18} />
        </div>
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">Dating-Kompetenzen</h3>
          <p className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">Entwicklung</p>
        </div>
      </div>

      <div className="flex-1 min-h-[200px] relative mt-2 -ml-2 -mr-2">
        {isLoading ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs text-stone-500 ">Lade Radar...</span>
          </div>
        ) : (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1, ease: "easeOut" }} className="w-full h-full">
            <ResponsiveContainer width="100%" height="100%">
            <RadarChart cx="50%" cy="50%" outerRadius="70%" data={data}>
              <PolarGrid stroke="currentColor" className="text-stone-200 dark:text-stone-700" strokeDasharray="3 3" />
              <PolarAngleAxis className="text-stone-500 dark:text-stone-400"
                dataKey="subject"
                tick={{ fill: 'currentColor', fontSize: 10, fontWeight: 500 }}
              />
              <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
              <Tooltip
                contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                itemStyle={{ fontSize: '12px', fontWeight: 600, color: '#10b981' }}
              />
              <Radar
                name="Kompetenz"
                dataKey="A"
                stroke="#10b981"
                fill="#10b981"
                fillOpacity={0.3}
                animationDuration={2000}
              />
            </RadarChart>
          </ResponsiveContainer>
          </motion.div>
        )}
      </div>
    </div>
  );
}
