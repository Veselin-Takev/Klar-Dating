import { klarStorage } from '../lib/userScopedStorage';
import { fetchDatePlans, fetchDateAvailability } from '../lib/datePlans';
import { useState, useEffect, useRef } from "react";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";

function loadHistoryDates(): { historyDates: string[]; uiError: string | null } {
  const saved = klarStorage.getItem('klar_dating_history');
  if (!saved) return { historyDates: [], uiError: null };
  try {
    const parsed: unknown = JSON.parse(saved);
    const entries: unknown[] = Array.isArray(parsed) ? parsed : [];
    const historyDates = entries.flatMap((p) => {
      if (!p || typeof p !== 'object') return [];
      const date = (p as { date?: unknown }).date;
      return typeof date === 'string' ? [date] : [];
    });
    return { historyDates, uiError: null };
  } catch (e) {
    console.warn(e);
    return { historyDates: [], uiError: "Fehler beim Laden/Verarbeiten der Daten." };
  }
}

function toLocalDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseToLocalDateKey(rawDate: string): string | null {
  const trimmed = rawDate.trim();
  const isoDayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDayOnly) {
    return `${isoDayOnly[1]}-${isoDayOnly[2]}-${isoDayOnly[3]}`;
  }
  const germanMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed);
  if (germanMatch) {
    const d = new Date(Number(germanMatch[3]), Number(germanMatch[2]) - 1, Number(germanMatch[1]));
    return Number.isFinite(d.getTime()) ? toLocalDateKey(d) : null;
  }
  const d = new Date(trimmed);
  if (!Number.isFinite(d.getTime())) return null;
  return toLocalDateKey(d);
}

export function MiniCalendarWidget() {
  const [initialHistory] = useState(loadHistoryDates);
  const [uiError, setUiError] = useState<string | null>(initialHistory.uiError);

  const [historyDates] = useState<string[]>(initialHistory.historyDates);
  const [plannedDates, setPlannedDates] = useState<string[]>([]);
  const [availDates, setAvailDates] = useState<string[]>([]);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const highlightCleanupRef = useRef<{ timer: number; el: HTMLElement } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([fetchDatePlans(), fetchDateAvailability()])
      .then(([plans, avails]) => {
        if (!active) return;
        setPlannedDates(plans.map(p => parseToLocalDateKey(p.date)).filter((d): d is string => d !== null));
        setAvailDates(avails.map(p => parseToLocalDateKey(p.date)).filter((d): d is string => d !== null));
      })
      .catch(() => {
        if (active) setUiError('Kalenderdaten konnten nicht geladen werden.');
      });
    return () => {
      active = false;
      if (highlightCleanupRef.current) {
        window.clearTimeout(highlightCleanupRef.current.timer);
        highlightCleanupRef.current.el.classList.remove('ring-2', 'ring-brand', 'dark:ring-brand-light', 'ring-offset-2', 'dark:ring-offset-stone-900');
        highlightCleanupRef.current = null;
      }
    };
  }, []);


  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDay = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
  // Adjust so Monday is 0
  const startDay = firstDay === 0 ? 6 : firstDay - 1;

  const monthName = currentDate.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });

  const prevMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));

  const handleDayClick = (day: number) => {
    const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }).replace('.', '');

    const el = document.getElementById(`entry-${dateStr}`);
    if (el) {
      if (highlightCleanupRef.current) {
        window.clearTimeout(highlightCleanupRef.current.timer);
        highlightCleanupRef.current.el.classList.remove('ring-2', 'ring-brand', 'dark:ring-brand-light', 'ring-offset-2', 'dark:ring-offset-stone-900');
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-brand', 'dark:ring-brand-light', 'ring-offset-2', 'dark:ring-offset-stone-900', 'transition-shadow');
      const timer = window.setTimeout(() => {
        el.classList.remove('ring-2', 'ring-brand', 'dark:ring-brand-light', 'ring-offset-2', 'dark:ring-offset-stone-900');
        highlightCleanupRef.current = null;
      }, 2000);
      highlightCleanupRef.current = { timer, el };
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-5 shadow-sm h-full flex flex-col justify-center">
      {uiError && <div className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
          <CalendarIcon size={18} className="text-brand dark:text-brand-light" />
          Date-Kalender
        </h3>
        <div className="flex items-center gap-2">
          <button aria-label="Vorheriger Monat" onClick={prevMonth} className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-200"><ChevronLeft size={16} /></button>
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 min-w-[70px] text-center">{monthName}</span>
          <button aria-label="Nächster Monat" onClick={nextMonth} className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-200"><ChevronRight size={16} /></button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center mb-2">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(d => (
          <div key={d} className="text-[10px] font-semibold text-stone-400">{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1 flex-1 content-start">
        {Array.from({ length: startDay }).map((_, i) => (
          <div key={`empty-${i}`} className="w-full aspect-square" />
        ))}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const day = i + 1;
          const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
          const dateKey = toLocalDateKey(d);
          const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }).replace('.', '');
          const hasEntry = historyDates.includes(dateStr) || historyDates.includes(dateKey);
          const isPlanned = plannedDates.includes(dateKey);
          const isAvail = availDates.includes(dateKey);
          const isToday = new Date().toDateString() === d.toDateString();

          return (
            <button
              key={day}
              onClick={() => handleDayClick(day)}
              disabled={!hasEntry && !isPlanned && !isAvail}
              className={`w-full aspect-square rounded-full flex items-center justify-center text-[11px] font-medium transition-all relative ${
                hasEntry
                  ? 'bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light hover:bg-brand/20 dark:hover:bg-brand-light/20 cursor-pointer'
                  : 'text-stone-500 hover:bg-stone-50 dark:hover:bg-stone-800'
              } ${isToday && !hasEntry ? 'border border-stone-200 dark:border-stone-700' : ''}`}
            >
              {day}
              {isPlanned && (
                <div className="absolute bottom-1 w-1 h-1 rounded-full bg-rose-500" />
              )}
              {!isPlanned && isAvail && (
                <div className="absolute bottom-1 w-1 h-1 rounded-full bg-emerald-500" />
              )}
              {!isPlanned && !isAvail && hasEntry && (
                <div className="absolute bottom-1 w-1 h-1 rounded-full bg-brand dark:bg-brand-light" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
