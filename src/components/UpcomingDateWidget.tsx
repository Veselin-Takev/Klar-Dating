import { klarStorage } from '../lib/userScopedStorage';
import { DATE_PLANS_CHANGED_EVENT, fetchDatePlans, type ServerPlannedDate } from '../lib/datePlans';
import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { Calendar as CalendarIcon, Clock, MapPin, Bell, BellOff, X } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export type PlannedDate = ServerPlannedDate;

const MOTIVATION_QUOTES = [
  "Sei einfach du selbst - das ist dein größter Trumpf!",
  "Atme tief durch. Du bist großartig, so wie du bist.",
  "Geh mit einem Lächeln rein und schau, was passiert.",
  "Es geht nicht darum perfekt zu sein, sondern echt.",
  "Hab Spaß und genieß den Moment!"
];

export function UpcomingDateWidget() {
  const navigate = useNavigate();
  const [upcomingDate, setUpcomingDate] = useState<PlannedDate | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<string>("");
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default"
  );
  const [showInAppToast, setShowInAppToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");

  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const plansRef = useRef<PlannedDate[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const savedNotified = klarStorage.getItem('klar_notified_dates');
    if (savedNotified) {
      try {
        const parsed: unknown = JSON.parse(savedNotified);
        if (Array.isArray(parsed)) {
          notifiedIdsRef.current = new Set(parsed.filter((item): item is string => typeof item === 'string'));
        }
      } catch (e) {
        console.warn(e);
      }
    }
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const requestNotificationPermission = () => {
    if (typeof window !== "undefined" && "Notification" in window) {
      void Notification.requestPermission()
        .then(p => { if (mountedRef.current) setPermission(p); })
        .catch(() => {});
    }
  };

  useEffect(() => {
    let active = true;

    const showToast = (msg: string) => {
      if (!active) return;
      setToastMessage(msg);
      setShowInAppToast(true);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        if (active) setShowInAppToast(false);
      }, 8000);
    };

    const triggerNotification = (dateId: string, matchName: string) => {
      if (notifiedIdsRef.current.has(dateId)) return;

      notifiedIdsRef.current.add(dateId);
      klarStorage.setItem('klar_notified_dates', JSON.stringify(Array.from(notifiedIdsRef.current)));

      let hash = 0;
      for (let i = 0; i < dateId.length; i += 1) {
        hash = (hash * 31 + dateId.charCodeAt(i)) >>> 0;
      }
      const quote = MOTIVATION_QUOTES[hash % MOTIVATION_QUOTES.length] || "Du packst das!";
      const title = `Date mit ${matchName}!`;

      if (permission === "granted" && "Notification" in window) {
        try {
          new Notification(title, { body: quote });
        } catch {
          // Ignore browser notification constructor errors
        }
      }

      showToast(quote);
    };

    const evaluateCountdown = () => {
      if (!active) return;
      const nowMs = Date.now();
      const nextDate = plansRef.current
        .filter(d => {
          const ts = Date.parse(d.date);
          return Number.isFinite(ts) && ts > nowMs - 60 * 60 * 1000;
        })
        .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0];

      if (!nextDate) {
        setUpcomingDate(null);
        return;
      }

      setUpcomingDate(nextDate);
      const diffMs = Date.parse(nextDate.date) - nowMs;
      if (diffMs <= 0) {
        setTimeRemaining('Jetzt!');
        if (!notifiedIdsRef.current.has(nextDate.id)) {
          triggerNotification(nextDate.id, nextDate.matchName);
        }
        return;
      }

      if (diffMs <= 15 * 60 * 1000 && !notifiedIdsRef.current.has(`${nextDate.id}_15m`)) {
        notifiedIdsRef.current.add(`${nextDate.id}_15m`);
        klarStorage.setItem('klar_notified_dates', JSON.stringify(Array.from(notifiedIdsRef.current)));
        if (permission === 'granted' && 'Notification' in window) {
          try {
            const notif = new Notification('Date rückt näher!', { body: 'Dein Date startet in 15 Minuten.' });
            notif.onclick = () => {
              window.focus();
              navigate('/rituals');
            };
          } catch {
            // Ignore browser notification constructor errors
          }
        }
        showToast('Dein Date startet in 15 Minuten.');
      }

      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const diffHours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      setTimeRemaining(`In ${diffDays ? `${diffDays}t ` : ''}${diffHours ? `${diffHours}h ` : ''}${diffMinutes}m`);
    };

    const refreshPlans = async (forceRefresh = false) => {
      try {
        const dates = await fetchDatePlans(forceRefresh);
        if (!active) return;
        plansRef.current = dates;
        evaluateCountdown();
      } catch {
        if (active) {
          plansRef.current = [];
          setUpcomingDate(null);
        }
      }
    };

    void refreshPlans(false);
    const handlePlansChanged = () => { void refreshPlans(true); };
    window.addEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
    const fetchInterval = window.setInterval(() => void refreshPlans(false), 60_000);
    const tickInterval = window.setInterval(evaluateCountdown, 15_000);

    return () => {
      active = false;
      window.removeEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
      window.clearInterval(fetchInterval);
      window.clearInterval(tickInterval);
    };
  }, [permission, navigate]);

  if (!upcomingDate) return null;

  const d = new Date(upcomingDate.date);
  const timeStr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const dateStr = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: 'short' });

  return (
    <>
      <div className="bg-brand/5 dark:bg-brand-light/5 border border-brand/20 dark:border-brand-light/20 rounded-2xl p-4 relative overflow-hidden group">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-medium text-brand dark:text-brand-light flex items-center gap-1.5">
            <CalendarIcon size={16} aria-hidden="true" />
            Nächstes Date
          </h3>
          <div className="flex items-center gap-2">
            {permission !== "granted" && (
              <button
                type="button"
                onClick={requestNotificationPermission}
                className="text-brand/50 hover:text-brand transition-colors p-1"
                aria-label="Push-Benachrichtigungen aktivieren"
                title="Push-Benachrichtigungen aktivieren"
              >
                <BellOff size={14} aria-hidden="true" />
              </button>
            )}
            <span className="text-xs font-bold text-brand dark:text-brand-light bg-brand/10 dark:bg-brand-light/10 px-2 py-1 rounded-full ">
              {timeRemaining}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <h4 className="font-semibold text-stone-900 dark:text-stone-100 truncate">
              {upcomingDate.matchName}
            </h4>
            <p className="text-sm text-stone-600 dark:text-stone-400 truncate flex items-center gap-1 mt-0.5">
              <MapPin size={12} aria-hidden="true" /> {upcomingDate.idea}
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-500 flex items-center gap-1 mt-0.5">
              <Clock size={12} aria-hidden="true" /> {dateStr}, {timeStr} Uhr
            </p>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {showInAppToast && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.9 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[90%] max-w-sm"
          >
            <div className="bg-white dark:bg-stone-800 border border-brand/20 dark:border-brand-light/20 shadow-md rounded-2xl p-4 flex gap-3">
              <div className="w-10 h-10 rounded-full bg-brand/10 dark:bg-brand-light/10 flex flex-col items-center justify-center shrink-0 text-brand dark:text-brand-light">
                <Bell size={20} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="font-semibold text-stone-900 dark:text-stone-100 text-sm">
                  Es ist soweit: Date mit {upcomingDate.matchName}!
                </h4>
                <p className="text-sm text-stone-600 dark:text-stone-300 mt-1">
                  {toastMessage}
                </p>
              </div>
              <button type="button" aria-label="Hinweis schließen"
                onClick={() => setShowInAppToast(false)}
                className="text-stone-400 hover:text-stone-600 self-start p-1"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
