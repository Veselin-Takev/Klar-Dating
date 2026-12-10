import { klarStorage } from '../lib/userScopedStorage';
import { useState } from "react";
import { CalendarDays, Star } from "lucide-react";

interface DateHistoryEntry {
  id: string;
  matchName: string;
  title: string;
  date: string;
  rating?: number;
  note?: string;
  photo?: string;
}

function loadYearTimeline(currentYear: number): DateHistoryEntry[] {
  const saved = klarStorage.getItem("klar_date_history");
  if (!saved) return [];
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];

    const validEntries: Array<{ entry: DateHistoryEntry; ts: number }> = [];
    for (let idx = 0; idx < parsed.length; idx++) {
      const item = parsed[idx];
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.date !== "string") continue;

      const dateObj = new Date(rec.date);
      const ts = dateObj.getTime();
      if (!Number.isFinite(ts) || dateObj.getFullYear() !== currentYear) continue;

      const rawRating = typeof rec.rating === "number" ? rec.rating : undefined;
      const rating =
        rawRating !== undefined && Number.isFinite(rawRating) && rawRating > 0
          ? Math.min(5, Math.max(1, Math.round(rawRating)))
          : undefined;

      validEntries.push({
        ts,
        entry: {
          id: typeof rec.id === "string" && rec.id ? rec.id : `year-${idx}`,
          matchName: typeof rec.matchName === "string" && rec.matchName.trim() ? rec.matchName.trim() : "Date",
          title: typeof rec.title === "string" ? rec.title : "",
          date: rec.date,
          rating,
          note: typeof rec.note === "string" ? rec.note : undefined,
          photo: typeof rec.photo === "string" ? rec.photo : undefined,
        },
      });
    }

    return validEntries
      .sort((a, b) => a.ts - b.ts)
      .map((item) => item.entry);
  } catch (e) {
    console.warn("Failed to parse date history", e);
    return [];
  }
}

export function YearInReviewWidget() {
  const currentYear = new Date().getFullYear();
  const [timeline] = useState<DateHistoryEntry[]>(() => loadYearTimeline(currentYear));

  const getMoodTag = (rating?: number) => {
    if (!rating) return { label: "Neutral", color: "bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300" };
    if (rating >= 4) return { label: "Top Date", color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" };
    if (rating === 3) return { label: "Ganz okay", color: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" };
    return { label: "Eher nicht", color: "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400" };
  };

  const formatDate = (dateString: string) => {
    const d = new Date(dateString);
    if (!Number.isFinite(d.getTime())) return dateString;
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' });
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm h-full flex flex-col">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <CalendarDays size={18} className="text-brand dark:text-brand-light" />
            Jahresrückblick {currentYear}
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
            Deine Dating-Timeline des laufenden Jahres
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pr-2 -mr-2">
        {timeline.length > 0 ? (
          <div className="relative border-l-2 border-stone-100 dark:border-stone-700 ml-3 py-2 space-y-6">
            {timeline.map((entry, index) => {
              const mood = getMoodTag(entry.rating);
              return (
                <div key={entry.id || index} className="relative pl-6">
                  {/* Timeline dot */}
                  <div className="absolute -left-[9px] top-1 w-4 h-4 rounded-full bg-white dark:bg-stone-800 border-2 border-brand dark:border-brand-light" />

                  <div className="flex flex-col gap-1">
                    <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider">
                      {formatDate(entry.date)}
                    </span>
                    <h4 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      Date mit {entry.matchName}
                    </h4>

                    <div className="flex flex-wrap gap-2 mt-1">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${mood.color}`}>
                        {mood.label}
                      </span>
                      {entry.rating && (
                        <div className="flex items-center gap-0.5 bg-stone-50 dark:bg-stone-800 px-1.5 py-0.5 rounded-full">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              size={8}
                              className={i < entry.rating! ? "text-amber-400 fill-amber-400" : "text-stone-300 dark:text-stone-700"}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-center text-sm text-stone-500 bg-stone-50 dark:bg-stone-800/50 rounded-xl p-4 min-h-[150px]">
            Noch keine Dates in diesem Jahr geloggt.<br/>
            Deine Timeline füllt sich bald!
          </div>
        )}
      </div>
    </div>
  );
}
