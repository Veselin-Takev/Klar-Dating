import { DATE_PLANS_CHANGED_EVENT, fetchDatePlans, type ServerPlannedDate } from '../lib/datePlans';
import { useState, useEffect } from "react";
import { Clock, CalendarHeart, ExternalLink, Download } from "lucide-react";
import { motion } from "motion/react";

function formatUtcCalendarTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function NextDateWidget() {
  const [uiError, setUiError] = useState<string | null>(null);

  const [nextDate, setNextDate] = useState<ServerPlannedDate | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<string>("");
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const updateDate = async (forceRefresh = false) => {
      try {
        const parsedDates = await fetchDatePlans(forceRefresh);
        if (!active) return;
        const now = new Date();
        const futureDates = parsedDates
          .filter(d => {
            const ts = Date.parse(d.date);
            return Number.isFinite(ts) && ts > now.getTime() - 60 * 60 * 1000;
          })
          .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
        const upcoming = futureDates[0];
        setNextDate(upcoming ?? null);
        setUiError(null);
        if (!upcoming) return;
        const diffMs = Date.parse(upcoming.date) - now.getTime();
        if (diffMs <= 0) { setTimeRemaining('Jetzt!'); setDaysRemaining(0); return; }
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        const diffHours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        setDaysRemaining(diffDays);
        const parts: string[] = [];
        if (diffDays > 0) parts.push(`${diffDays}t`);
        if (diffDays > 0 || diffHours > 0) parts.push(`${diffHours}h`);
        parts.push(`${diffMinutes}m`);
        setTimeRemaining(`In ${parts.join(' ')}`);
      } catch (e) {
        console.warn(e);
        if (active) setUiError('Date-Kalender konnte nicht geladen werden.');
      }
    };
    void updateDate(false);
    const handlePlansChanged = () => { void updateDate(true); };
    window.addEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
    const interval = window.setInterval(() => void updateDate(false), 60_000);
    return () => {
      active = false;
      window.removeEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
      window.clearInterval(interval);
    };
  }, []);

  const downloadICS = (title: string, description: string, dateStr: string, matchName: string) => {
    const startTs = Date.parse(dateStr);
    if (!Number.isFinite(startTs)) return;
    const startDate = new Date(startTs);
    const endDate = new Date(startTs + 120 * 60000); // 2 hours
    const escapeIcs = (value: string) =>
      value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Klar Dating//Date Planner//DE',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `DTSTART:${formatUtcCalendarTimestamp(startDate)}`,
      `DTEND:${formatUtcCalendarTimestamp(endDate)}`,
      `SUMMARY:${escapeIcs(`Date mit ${matchName}`)}`,
      `DESCRIPTION:${escapeIcs(`${title} - ${description}`)}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = matchName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'date';
    link.download = `date_${safeName}.ics`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const googleCalendarUrl = (() => {
    if (!nextDate) return '#';
    const startTs = Date.parse(nextDate.date);
    if (!Number.isFinite(startTs)) return '#';
    const start = new Date(startTs);
    const end = new Date(startTs + 120 * 60000);
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=Date+mit+${encodeURIComponent(nextDate.matchName)}&dates=${formatUtcCalendarTimestamp(start)}/${formatUtcCalendarTimestamp(end)}&details=${encodeURIComponent(nextDate.idea || '')}`;
  })();

  if (!nextDate) {
    return (
      <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-3xl p-6 shadow-sm h-full flex flex-col justify-center items-center text-center relative z-10 overflow-hidden">
      {uiError && <div className="p-3 m-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

        <div className="w-12 h-12 bg-stone-100 dark:bg-stone-800 rounded-full flex items-center justify-center mb-4 text-stone-400 dark:text-stone-500">
          <CalendarHeart size={24} aria-hidden="true" />
        </div>
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 mb-1">Kein anstehendes Date</h3>
        <p className="text-xs text-stone-500 dark:text-stone-400">Nutze den Date-Planer, um dein nächstes Date zu organisieren.</p>
      </div>
    );
  }

  const dateObj = new Date(nextDate.date);
  const formattedDate = dateObj.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: 'short' });
  const formattedTime = dateObj.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="bg-gradient-to-br from-brand/10 to-transparent dark:from-brand-light/10 dark:to-transparent border border-brand/20 dark:border-brand-light/20 rounded-3xl p-6 shadow-sm h-full flex flex-col relative z-10 overflow-hidden">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <CalendarHeart size={20} className="text-brand dark:text-brand-light" aria-hidden="true" />
            Nächstes Date
          </h3>
          <p className="text-xs font-bold uppercase tracking-wider text-brand dark:text-brand-light mt-2 flex items-center gap-1.5">
            <Clock size={12} aria-hidden="true" />
            {timeRemaining}
          </p>
        </div>

        {daysRemaining !== null && daysRemaining <= 1 && (
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="flex items-center justify-center bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 px-2 py-1 rounded text-[10px] font-bold uppercase"
          >
            Bald!
          </motion.div>
        )}
      </div>

      <div className="flex-1 mt-2 space-y-4">
        <div>
          <h4 className="text-2xl font-serif text-stone-900 dark:text-stone-100 leading-tight">
            mit {nextDate.matchName}
          </h4>
          <p className="text-sm font-medium text-stone-600 dark:text-stone-400 mt-1 flex items-center gap-1.5">
            <CalendarHeart size={14} className="text-stone-400" aria-hidden="true" />
            {formattedDate}, {formattedTime} Uhr
          </p>
        </div>

        <div className="bg-white/60 dark:bg-stone-800/60 p-3 rounded-xl border border-stone-200/50 dark:border-stone-700/50 ">
          <p className="text-xs text-stone-800 dark:text-stone-200 leading-relaxed font-medium">
            {nextDate.idea || "Keine spezifische Idee hinterlegt"}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 mt-4 pt-4 border-t border-brand/10 dark:border-brand-light/10">
        <a
          href={googleCalendarUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-1 py-2 px-2 bg-white dark:bg-stone-800 rounded-xl text-xs font-medium text-stone-700 dark:text-stone-300 border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors flex items-center justify-center gap-1.5"
        >
          <ExternalLink size={14} aria-hidden="true" />
          Google
        </a>
        <button
          type="button"
          onClick={() => downloadICS(nextDate.idea || "Date", "Date Erinnerung", nextDate.date, nextDate.matchName)}
          className="flex-1 py-2 px-2 bg-white dark:bg-stone-800 rounded-xl text-xs font-medium text-stone-700 dark:text-stone-300 border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors flex items-center justify-center gap-1.5"
        >
          <Download size={14} aria-hidden="true" />
          .ics
        </button>
      </div>
    </div>
  );
}
