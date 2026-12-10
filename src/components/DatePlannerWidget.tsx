import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Sparkles, MapPin, Clock, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../lib/AuthContext';
import {
  fetchDateAvailability,
  fetchDatePlans,
  invalidateDateAvailabilityCache,
  invalidateDatePlansCache,
} from '../lib/datePlans';

interface Connection { id: string; name: string; age: number; }
interface Idea { id: string; title: string; description: string; locationType: string; city: string; region: string; connectionName: string; }
interface PlannedDate { id: string; connectionUid: string; connectionName: string; title: string; description: string; city: string; region: string; vibe: 'Casual'|'Romantic'|'Adventure'; startsAt: string; remindMe: boolean; reminderAt: string | null; }
interface Availability { id: string; startsAt: string; }

interface DatePlannerWidgetProps {
  userInterests: string[];
  location: string | null;
  profiles?: Array<{ id: string; name: string; age: number }>;
}

const VIBES = ['Casual', 'Romantic', 'Adventure'] as const;
const VIBE_LABELS: Record<(typeof VIBES)[number], string> = {
  Casual: 'Entspannt',
  Romantic: 'Romantisch',
  Adventure: 'Abenteuer',
};

function formatDateTimeSafe(value: string): string {
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? new Date(ts).toLocaleString('de-DE') : 'Termin offen';
}

async function parseJsonObject(response: Response): Promise<Record<string, unknown>> {
  try {
    const text = await response.text();
    if (!text) return {};
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function DatePlannerWidget({ location }: DatePlannerWidgetProps) {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [city, setCity] = useState(location || '');
  const [region, setRegion] = useState('');
  const [vibe, setVibe] = useState<typeof VIBES[number]>('Casual');
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [plans, setPlans] = useState<PlannedDate[]>([]);
  const [availability, setAvailability] = useState<Availability[]>([]);
  const [selectedIdea, setSelectedIdea] = useState<Idea | null>(null);
  const [startsAt, setStartsAt] = useState('');
  const [remindMe, setRemindMe] = useState(false);
  const [availabilityAt, setAvailabilityAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (authLoading || !activeUid) {
      return () => {
        mountedRef.current = false;
      };
    }
    let active = true;
    void (async () => {
      try {
        const [c, loadedPlans, loadedAvailability] = await Promise.all([
          authFetch('/api/date-planner/connections'),
          fetchDatePlans().catch(() => null),
          fetchDateAvailability().catch(() => null),
        ]);
        if (!active) return;
        if (c.ok) {
          const data = await parseJsonObject(c);
          if (active) setConnections(Array.isArray(data.connections) ? (data.connections as Connection[]) : []);
        }
        if (loadedPlans && active) {
          setPlans(loadedPlans as unknown as PlannedDate[]);
        }
        if (loadedAvailability && active) {
          setAvailability(loadedAvailability);
        }
      } catch {
        if (active) setMessage('Date-Daten konnten nicht geladen werden.');
      }
    })();
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [activeUid, authLoading]);

  const selectedConnection = useMemo(() => connections.find(c => c.id === selectedProfileId), [connections, selectedProfileId]);

  const generate = async () => {
    if (!city.trim()) return;
    setLoading(true); setMessage('');
    try {
      const response = await authFetch('/api/date-planner/ideas', {
        method: 'POST', body: JSON.stringify({ connectionUid: selectedProfileId || 'general', city: city.trim(), region: region.trim(), vibe }),
      });
      const data = await parseJsonObject(response);
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Date-Ideen derzeit nicht verfügbar.');
      if (mountedRef.current) setIdeas(Array.isArray(data.ideas) ? (data.ideas as Idea[]) : []);
    } catch (error) {
      if (mountedRef.current) setMessage(error instanceof Error ? error.message : 'Date-Ideen konnten nicht geladen werden.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const savePlan = async () => {
    if (!selectedIdea || !startsAt) return;
    const parsedStartsAt = Date.parse(startsAt);
    if (!Number.isFinite(parsedStartsAt)) {
      setMessage('Bitte wähle ein gültiges Datum aus.');
      return;
    }
    setLoading(true); setMessage('');
    try {
      const response = await authFetch('/api/date-plans', {
        method: 'POST', body: JSON.stringify({
          connectionUid: selectedProfileId || 'general',
          connectionName: selectedConnection?.name ?? 'Persönlicher Termin',
          title: selectedIdea.title,
          description: selectedIdea.description,
          city: city.trim(),
          region: region.trim(),
          vibe,
          startsAt: new Date(parsedStartsAt).toISOString(),
          remindMe,
        }),
      });
      const data = await parseJsonObject(response);
      if (!response.ok || !data.plan || typeof data.plan !== 'object') {
        throw new Error(typeof data.error === 'string' ? data.error : 'Date konnte nicht gespeichert werden.');
      }
      invalidateDatePlansCache();
      if (!mountedRef.current) return;
      const savedPlan = data.plan as PlannedDate;
      setPlans(prev => [...prev, savedPlan].sort((a, b) => (Date.parse(a.startsAt) || 0) - (Date.parse(b.startsAt) || 0)));
      setSelectedIdea(null); setStartsAt(''); setRemindMe(false);
      setMessage('Date wurde im Kalender gespeichert.');
    } catch (error) {
      if (mountedRef.current) setMessage(error instanceof Error ? error.message : 'Speichern fehlgeschlagen.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const deletePlan = async (id: string) => {
    setMessage('');
    try {
      const response = await authFetch(`/api/date-plans/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!mountedRef.current) return;
      if (response.ok) {
        invalidateDatePlansCache();
        setPlans(prev => prev.filter(p => p.id !== id));
      } else {
        setMessage('Date konnte nicht gelöscht werden.');
      }
    } catch {
      if (mountedRef.current) setMessage('Date konnte nicht gelöscht werden.');
    }
  };

  const addAvailability = async () => {
    if (!availabilityAt) return;
    const parsedAvailabilityAt = Date.parse(availabilityAt);
    if (!Number.isFinite(parsedAvailabilityAt)) {
      setMessage('Bitte wähle ein gültiges Datum für deine Verfügbarkeit aus.');
      return;
    }
    setMessage('');
    try {
      const response = await authFetch('/api/date-availability', {
        method: 'POST',
        body: JSON.stringify({ startsAt: new Date(parsedAvailabilityAt).toISOString() }),
      });
      const data = await parseJsonObject(response);
      if (!mountedRef.current) return;
      if (response.ok && data.availability && typeof data.availability === 'object') {
        invalidateDateAvailabilityCache();
        const savedAvailability = data.availability as Availability;
        setAvailability(prev => [...prev, savedAvailability].sort((a, b) => (Date.parse(a.startsAt) || 0) - (Date.parse(b.startsAt) || 0)));
        setAvailabilityAt('');
      } else {
        setMessage(typeof data.error === 'string' ? data.error : 'Verfügbarkeit konnte nicht gespeichert werden.');
      }
    } catch {
      if (mountedRef.current) setMessage('Verfügbarkeit konnte nicht gespeichert werden.');
    }
  };

  const deleteAvailability = async (id: string) => {
    setMessage('');
    try {
      const response = await authFetch(`/api/date-availability/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!mountedRef.current) return;
      if (response.ok) {
        invalidateDateAvailabilityCache();
        setAvailability(prev => prev.filter(a => a.id !== id));
      } else {
        setMessage('Verfügbarkeit konnte nicht gelöscht werden.');
      }
    } catch {
      if (mountedRef.current) setMessage('Verfügbarkeit konnte nicht gelöscht werden.');
    }
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm space-y-5 text-stone-900 dark:text-stone-100">
      <div>
        <h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2"><Sparkles size={18} aria-hidden="true" className="text-brand dark:text-brand-light" />Date-Planer</h3>
        <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">Verbindung, Region/Stadt und Vibe auswählen; Vorschläge und Kalenderdaten werden serverseitig gespeichert.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-stone-700 dark:text-stone-300">Verbindung
          <select value={selectedProfileId} onChange={e => setSelectedProfileId(e.target.value)} className="mt-1 w-full rounded-xl border border-stone-200 dark:border-stone-700 p-3 text-sm bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100" aria-label="Verbindung auswählen">
            <option value="">Allgemein (ohne feste Verbindung)</option>{connections.map(c => <option key={c.id} value={c.id}>{c.age > 0 ? `${c.name} (${c.age})` : c.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-stone-700 dark:text-stone-300">Stadt
          <input value={city} onChange={e => setCity(e.target.value)} placeholder="München, Berlin …" className="mt-1 w-full rounded-xl border border-stone-200 dark:border-stone-700 p-3 text-sm bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100" />
        </label>
        <label className="text-xs font-medium text-stone-700 dark:text-stone-300">Region / Viertel
          <input value={region} onChange={e => setRegion(e.target.value)} placeholder="z. B. Innenstadt" className="mt-1 w-full rounded-xl border border-stone-200 dark:border-stone-700 p-3 text-sm bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100" />
        </label>
        <div><span className="text-xs font-medium text-stone-700 dark:text-stone-300">Vibe</span><div className="mt-1 grid grid-cols-3 gap-2">{VIBES.map(v => <button type="button" key={v} aria-pressed={vibe === v} onClick={() => setVibe(v)} className={`rounded-xl border p-2 text-xs transition-colors ${vibe === v ? 'border-brand dark:border-brand-light bg-brand/10 dark:bg-brand-light/15 text-brand dark:text-brand-light font-medium' : 'border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700/50'}`}>{VIBE_LABELS[v]}</button>)}</div></div>
      </div>
      <button type="button" onClick={generate} disabled={loading || !city.trim()} className="w-full rounded-xl bg-accent hover:bg-accent-strong text-on-accent font-medium p-3 transition-colors disabled:opacity-50">{loading ? 'Plane …' : 'Date-Ideen generieren'}</button>
      {message && <p role="status" aria-live="polite" className="text-sm text-stone-600 dark:text-stone-300">{message}</p>}

      {ideas.length > 0 && <div className="space-y-2"><h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">Vorschläge</h4>{ideas.map(idea => <article key={idea.id} className="rounded-xl border border-stone-200 dark:border-stone-700 p-3"><h5 className="font-medium text-stone-900 dark:text-stone-100">{idea.title}</h5><p className="text-sm text-stone-500 dark:text-stone-400">{idea.description}</p><p className="text-xs text-stone-400 dark:text-stone-500 mt-1">{idea.locationType} · {idea.city}{idea.region ? ` · ${idea.region}` : ''}</p><button type="button" onClick={() => setSelectedIdea(idea)} className="mt-2 rounded-lg bg-stone-100 dark:bg-stone-700 text-stone-800 dark:text-stone-100 hover:bg-stone-200 dark:hover:bg-stone-600 px-3 py-2 text-xs font-medium transition-colors">Date eintragen</button></article>)}</div>}

      {selectedIdea && <div className="rounded-xl border border-brand/30 dark:border-brand-light/30 p-4 space-y-3"><h4 className="font-medium text-stone-900 dark:text-stone-100">{selectedIdea.title}</h4><label className="text-xs font-medium text-stone-700 dark:text-stone-300 flex flex-col gap-1">Datum und Uhrzeit<input type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} className="rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100 p-2 text-sm" /></label><label className="flex items-start gap-2 text-sm text-stone-700 dark:text-stone-300"><input type="checkbox" checked={remindMe} onChange={e => setRemindMe(e.target.checked)} />2 Stunden vorher an Ort & Checkliste erinnern</label><div className="flex gap-2"><button type="button" onClick={() => setSelectedIdea(null)} className="flex-1 rounded-lg bg-stone-100 dark:bg-stone-700 text-stone-800 dark:text-stone-100 hover:bg-stone-200 dark:hover:bg-stone-600 p-2 font-medium transition-colors">Abbrechen</button><button type="button" onClick={savePlan} disabled={!startsAt || loading} className="flex-1 rounded-lg bg-accent hover:bg-accent-strong text-on-accent font-medium p-2 transition-colors disabled:opacity-50">Speichern</button></div></div>}

      <div className="space-y-2"><h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400 flex items-center gap-1"><CalendarDays size={14} aria-hidden="true" /> Geplante Dates</h4>{plans.length === 0 ? <p className="text-sm text-stone-500 dark:text-stone-400">Noch keine Dates geplant.</p> : plans.map(plan => <div key={plan.id} className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 dark:border-stone-700 p-3"><div><p className="font-medium text-stone-900 dark:text-stone-100">{plan.title} · {plan.connectionName}</p><p className="text-xs text-stone-500 dark:text-stone-400"><Clock size={12} aria-hidden="true" className="inline" /> {formatDateTimeSafe(plan.startsAt)} · <MapPin size={12} aria-hidden="true" className="inline" /> {plan.city}{plan.region ? `, ${plan.region}` : ''}</p><p className="text-xs text-stone-400 dark:text-stone-500">{plan.remindMe ? 'Erinnerung 2 Stunden vorher aktiv' : 'Keine Erinnerung'}</p></div><button type="button" onClick={() => void deletePlan(plan.id)} aria-label={`Date ${plan.title} löschen`} className="p-2 text-stone-500 hover:text-red-500 transition-colors"><Trash2 size={15} aria-hidden="true" /></button></div>)}</div>

      <div className="space-y-2"><h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">Verfügbarkeiten</h4><div className="flex gap-2"><input type="datetime-local" aria-label="Verfügbarkeit Datum und Uhrzeit" value={availabilityAt} onChange={e => setAvailabilityAt(e.target.value)} className="flex-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100 p-2 text-sm" /><button type="button" aria-label="Verfügbarkeit hinzufügen" onClick={() => void addAvailability()} disabled={!availabilityAt} className="rounded-lg bg-stone-100 dark:bg-stone-700 text-stone-800 dark:text-stone-100 hover:bg-stone-200 dark:hover:bg-stone-600 px-3 transition-colors disabled:opacity-50"> <Plus size={16} aria-hidden="true" /> </button></div>{availability.map(item => <div key={item.id} className="flex justify-between text-sm text-stone-700 dark:text-stone-300"><span>{formatDateTimeSafe(item.startsAt)}</span><button type="button" onClick={() => void deleteAvailability(item.id)} aria-label="Verfügbarkeit löschen" className="text-stone-500 hover:text-red-500 transition-colors"><Trash2 size={14} aria-hidden="true" /></button></div>)}</div>
    </div>
  );
}
