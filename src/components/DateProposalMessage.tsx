import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router";
import { CalendarDays, Clock, CheckCheck, Bell } from "lucide-react";

const MAX_SETTIMEOUT_MS = 2_147_483_647;

function showLocalNotification(title: string, options: NotificationOptions, onClick?: () => void) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const notif = new Notification(title, options);
    if (onClick) notif.onclick = onClick;
  } catch {
    // Ignore browser notification constructor errors (e.g. restricted SW contexts)
  }
}

interface DateProposalDetails { title: string; description: string; time: string }
interface DateProposalMessageData { role: string; proposalDetails: DateProposalDetails; isRead?: boolean }
interface DateProposalMessageProps {
  msg: DateProposalMessageData;
  profileName: string;
}

export function DateProposalMessage({ msg, profileName }: DateProposalMessageProps) {
  const navigate = useNavigate();
  const [showReminderPicker, setShowReminderPicker] = useState(false);
  const [reminderDate, setReminderDate] = useState("");
  const [remindersSet, setRemindersSet] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const timerIdsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      timerIdsRef.current.forEach((timerId) => clearTimeout(timerId));
      timerIdsRef.current = [];
    };
  }, []);

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reminderDate) return;
    setStatusNotice(null);

    const date = new Date(reminderDate);
    if (!Number.isFinite(date.getTime())) return;

    if (typeof window === "undefined" || !("Notification" in window)) {
      setStatusNotice("Dein Browser unterstützt keine lokalen Benachrichtigungen.");
      return;
    }

    let permission: NotificationPermission = "denied";
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
    if (!mountedRef.current) return;

    if (permission === "granted") {
      timerIdsRef.current.forEach((timerId) => clearTimeout(timerId));
      timerIdsRef.current = [];

      const now = Date.now();
      const targetTime = date.getTime();

      const scheduleSafe = (targetMs: number, cb: () => void) => {
        const delay = targetMs - now;
        if (delay > 0 && delay <= MAX_SETTIMEOUT_MS) {
          const timerId = setTimeout(() => {
            if (!mountedRef.current) return;
            cb();
          }, delay);
          timerIdsRef.current.push(timerId);
        }
      };

      scheduleSafe(targetTime - 24 * 60 * 60 * 1000, () => {
        showLocalNotification("Date Erinnerung", { body: `Morgen ist dein Date: ${msg.proposalDetails.title}!` });
      });

      scheduleSafe(targetTime - 1 * 60 * 60 * 1000, () => {
        showLocalNotification("Date Erinnerung", { body: `In einer Stunde ist dein Date: ${msg.proposalDetails.title}!` });
      });

      scheduleSafe(targetTime - 15 * 60 * 1000, () => {
        showLocalNotification(
          "Bereit fürs Date?",
          { body: "Zeit für dein 2-Minuten Dating-Ritual (Atemübungen), um entspannt zu starten. Tippe hier!" },
          () => {
            window.focus();
            navigate('/rituals');
          }
        );
      });

      showLocalNotification("Erinnerungen geplant", {
        body: `Wir erinnern dich 24h, 1h und 15 Minuten (Ritual-Reminder) vor deinem Date am ${date.toLocaleDateString('de-DE')}.`,
      });

      setRemindersSet(true);
      setShowReminderPicker(false);
    } else {
      setStatusNotice("Benachrichtigungen wurden im Browser nicht freigegeben.");
    }
  };

  const role = msg.role;
  const details = msg.proposalDetails;
  const eventTitle = encodeURIComponent(`Date mit ${role === 'user' ? profileName : 'Mir'}: ${details.title}`);
  const eventDetails = encodeURIComponent(details.description);
  const calendarHref = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${eventTitle}&details=${eventDetails}`;

  return (
    <div className={`max-w-[80%] rounded-2xl px-4 py-2 ${
      role === 'user'
        ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-tr-sm'
        : 'bg-white dark:bg-stone-800 border border-stone-100 dark:border-stone-700 rounded-tl-sm'
    }`}>
      <div className="flex flex-col gap-2 mb-1 mt-1">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <CalendarDays size={16} /> Date-Vorschlag
        </div>
        <div className={`p-3 rounded-xl ${role === 'user' ? 'bg-white/20' : 'bg-stone-50 dark:bg-stone-800'}`}>
          <h5 className="font-medium text-sm mb-1">{details.title}</h5>
          <p className="text-xs opacity-90 mb-2">{details.description}</p>
          <div className="flex items-center gap-1 text-xs opacity-90 mb-3">
            <Clock size={12} /> {details.time}
          </div>
          <div className="flex flex-col gap-2">
            <a
              href={calendarHref}
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full py-1.5 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                role === 'user'
                  ? 'bg-white text-brand hover:bg-white/90'
                  : 'bg-brand text-white hover:bg-brand/90'
              }`}
            >
              <CalendarDays size={14} />
              In Kalender eintragen
            </a>

            {!remindersSet ? (
              <button
                type="button"
                onClick={() => setShowReminderPicker(!showReminderPicker)}
                className={`w-full py-1.5 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  role === 'user'
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-stone-200 dark:bg-stone-700 hover:bg-stone-300 dark:hover:bg-stone-600 text-stone-800 dark:text-stone-200'
                }`}
              >
                <Bell size={14} />
                Erinnerungen aktivieren
              </button>
            ) : (
              <div className={`text-center text-[10px] py-1 ${role === 'user' ? 'text-white/80' : 'text-stone-500'}`}>
                Erinnerungen inkl. Ritual-Reminder aktiviert ✓
              </div>
            )}

            {statusNotice && (
              <p role="status" className={`text-[11px] text-center py-1 ${role === 'user' ? 'text-white/90' : 'text-stone-600 dark:text-stone-300'}`}>
                {statusNotice}
              </p>
            )}

            {showReminderPicker && !remindersSet && (
              <form onSubmit={handleSchedule} className="mt-2 flex flex-col gap-2">
                <input
                  type="datetime-local"
                  required
                  value={reminderDate}
                  onChange={(e) => setReminderDate(e.target.value)}
                  className={`w-full p-2 text-xs rounded-lg border ${
                    role === 'user'
                      ? 'bg-white text-stone-900 border-white/50'
                      : 'bg-white dark:bg-stone-800 border-stone-300 dark:border-stone-600'
                  }`}
                />
                <button
                  type="submit"
                  className={`w-full py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    role === 'user'
                      ? 'bg-white text-brand hover:bg-white/90'
                      : 'bg-brand text-white hover:bg-brand/90'
                  }`}
                >
                  Speichern
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
      {role === 'user' && (
        <div className="flex justify-end mt-1">
          <CheckCheck size={14} className={msg.isRead ? "text-blue-500" : "text-brand-light/70 dark:text-brand/50"} />
        </div>
      )}
    </div>
  );
}
