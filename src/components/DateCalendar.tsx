import { useEffect, useState, useRef } from 'react';
import { Calendar as CalendarIcon, Clock, MapPin, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/authFetch';
import { DATE_PLANS_CHANGED_EVENT, fetchDatePlans, invalidateDatePlansCache } from '../lib/datePlans';
import { useAuth } from '../lib/AuthContext';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../i18n/format';
import { normalizeLanguage } from '../i18n/locale';

interface PlannedDate { id: string; connectionName: string; title: string; description: string; city: string; region: string; startsAt: string; remindMe: boolean; }

export function DateCalendar() {
  const { user, loading: authLoading } = useAuth();
  const { i18n } = useTranslation();
  const language = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const activeUid = user?.uid ?? null;
  const [loadedForUid, setLoadedForUid] = useState<string | null>(null);
  const [dates, setDates] = useState<PlannedDate[]>([]);
  const [message, setMessage] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (authLoading || !activeUid) {
      return;
    }
    let active = true;
    const loadPlans = async (forceRefresh = false) => {
      try {
        const plans = await fetchDatePlans(forceRefresh);
        if (active) {
          setDates(plans.map(plan => ({
            id: plan.id,
            connectionName: plan.connectionName,
            title: plan.title,
            description: plan.description,
            city: plan.city,
            region: plan.region ?? '',
            startsAt: plan.startsAt,
            remindMe: plan.remindMe,
          })));
          setMessage('');
        }
      } catch {
        if (active) {
          setDates([]);
          setMessage('Kalender nicht verfügbar.');
        }
      } finally {
        if (active) setLoadedForUid(activeUid);
      }
    };
    const handlePlansChanged = () => { void loadPlans(true); };
    void loadPlans(false);
    window.addEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
    return () => {
      active = false;
      window.removeEventListener(DATE_PLANS_CHANGED_EVENT, handlePlansChanged);
    };
  }, [activeUid, authLoading]);

  const loading = authLoading || (activeUid !== null && loadedForUid !== activeUid);
  const visibleDates = activeUid && loadedForUid === activeUid ? dates : [];
  const visibleMessage = activeUid && loadedForUid === activeUid ? message : '';

  const remove = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    try {
      const response = await authFetch(`/api/date-plans/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!mountedRef.current) return;
      if (response.ok) {
        invalidateDatePlansCache();
        setDates(prev => prev.filter(item => item.id !== id));
      } else {
        setMessage('Date konnte nicht gelöscht werden.');
      }
    } catch {
      if (mountedRef.current) setMessage('Date konnte nicht gelöscht werden.');
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const displayDate = (value: string) => {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? formatDate(timestamp, language, timeZone) : 'Datum nicht verfügbar';
  };

  return <div className="flex-1 overflow-y-auto p-6 space-y-6">
    <div className="flex items-center gap-2"><CalendarIcon className="text-brand dark:text-brand-light" size={24} aria-hidden="true" /><div><h3 className="text-xl font-serif text-stone-900 dark:text-stone-100">Date-Kalender</h3><p className="text-xs text-stone-500 dark:text-stone-400">Serverseitig gespeicherte Termine und Erinnerungen.</p></div></div>
    {visibleMessage && <p role="status" aria-live="polite" className="text-sm text-stone-600 dark:text-stone-300">{visibleMessage}</p>}
    {loading ? <p className="text-sm text-stone-500 dark:text-stone-400">Kalender wird geladen …</p> : visibleDates.length === 0 ? <div className="text-center py-12 rounded-2xl border border-dashed border-stone-200 dark:border-stone-700"><CalendarIcon size={48} className="mx-auto text-stone-300 dark:text-stone-600 mb-4" aria-hidden="true" /><p className="text-stone-500 dark:text-stone-400">Noch keine Dates geplant.</p></div> : <div className="space-y-3">{visibleDates.map(d => <article key={d.id} className="rounded-2xl border border-stone-200 dark:border-stone-700 p-4 bg-white dark:bg-stone-800"><div className="flex justify-between gap-3"><div><h4 className="font-semibold text-stone-900 dark:text-stone-100">{d.title}</h4><p className="text-sm text-stone-600 dark:text-stone-300">mit {d.connectionName}</p><p className="text-xs text-stone-500 dark:text-stone-400 mt-1"><Clock size={12} className="inline" aria-hidden="true" /> {displayDate(d.startsAt)}</p><p className="text-xs text-stone-500 dark:text-stone-400"><MapPin size={12} className="inline" aria-hidden="true" /> {d.city}{d.region ? ` · ${d.region}` : ''}</p><p className="text-xs text-stone-400 dark:text-stone-500 mt-1">{d.remindMe ? '2-Stunden-Erinnerung aktiv' : 'Keine Erinnerung'}</p></div><button type="button" disabled={deletingId === d.id} onClick={() => void remove(d.id)} aria-label={`Date ${d.title} löschen`} className="p-2 text-stone-500 hover:text-red-500 transition-colors disabled:opacity-40"><Trash2 size={16} aria-hidden="true" /></button></div><p className="mt-3 text-sm text-stone-600 dark:text-stone-300">{d.description}</p></article>)}</div>}
  </div>;
}
