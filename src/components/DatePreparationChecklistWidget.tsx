import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ListTodo, Circle, Sparkles, Share2 } from 'lucide-react';
import { motion } from 'motion/react';
import { fetchDateChecklist, getAuthToken } from '../lib/api';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../lib/AuthContext';
import { enqueueDatePrepChecklist, flushDatePrepChecklist, loadQueuedDatePrepChecklist, DATE_PREP_CHECKLIST_DEFAULTS } from '../lib/offlineQueue';

interface CheckItem { id: string; category: 'Praktisches' | 'Outfit & Styling' | 'Mindset' | 'Gesprächsthemen'; text: string; checked: boolean; }
interface Props { userInterests: string[]; }

const CATEGORY_MAP: Record<string, CheckItem['category']> = {
  'Outfit & Grooming': 'Outfit & Styling', Outfit: 'Outfit & Styling',
  Mindset: 'Mindset', Gespräch: 'Gesprächsthemen', Gesprächsthemen: 'Gesprächsthemen', Praktisches: 'Praktisches',
};

const defaults = Object.keys(DATE_PREP_CHECKLIST_DEFAULTS);

export function DatePreparationChecklistWidget({ userInterests }: Props) {
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const interestsKey = userInterests.join('|');
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [items, setItems] = useState<CheckItem[]>([]);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!uid) return;
    let active = true;
    const makeItems = (generated: Array<{ category?: string; text: string }>, state: Record<string, boolean>) =>
      generated.slice(0, 24).map((item, index) => ({
        id: defaults[index] ?? `generated-${index}`,
        category: CATEGORY_MAP[item.category ?? ''] ?? 'Praktisches',
        text: item.text,
        checked: state[defaults[index] ?? `generated-${index}`] === true,
      }));

    void (async () => {
      try {
        const serverResponse = await authFetch('/api/checklists/date_prep');
        const serverData = serverResponse.ok
          ? (await serverResponse.json().catch(() => ({})) as { checklist?: Record<string, boolean> })
          : {};
        let state = serverData?.checklist && typeof serverData.checklist === 'object'
          ? { ...DATE_PREP_CHECKLIST_DEFAULTS, ...serverData.checklist }
          : { ...DATE_PREP_CHECKLIST_DEFAULTS };
        const queued = await loadQueuedDatePrepChecklist(uid);
        if (queued) state = { ...state, ...queued };
        const interestsList = interestsKey ? interestsKey.split('|') : ['Allgemein'];
        const generated = await fetchDateChecklist(interestsList);
        if (!active) return;
        setItems(makeItems(generated, state));
        setMessage('');
        try {
          const token = await getAuthToken();
          if (active && token) await flushDatePrepChecklist({ ownerUid: uid, token });
        } catch {
          // Background flush errors should not discard the loaded checklist.
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Checkliste konnte nicht geladen werden.');
      } finally {
        if (active) setLoadedUid(uid);
      }
    })();

    return () => { active = false; };
  }, [uid, interestsKey]);

  useEffect(() => {
    if (!uid) return;
    const sync = () => {
      void getAuthToken()
        .then(token => (token ? flushDatePrepChecklist({ ownerUid: uid, token }) : undefined))
        .catch(() => {});
    };
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [uid]);

  const loading = Boolean(uid) && loadedUid !== uid;
  const visibleItems = useMemo(() => (uid && loadedUid === uid ? items : []), [uid, loadedUid, items]);

  const toggle = async (id: string) => {
    if (!uid) return;
    const next = visibleItems.map(item => item.id === id ? { ...item, checked: !item.checked } : item);
    setItems(next);
    const state = { ...DATE_PREP_CHECKLIST_DEFAULTS };
    next.forEach(item => { state[item.id] = item.checked; });
    try {
      await enqueueDatePrepChecklist(uid, state);
      const token = await getAuthToken();
      if (token && navigator.onLine) await flushDatePrepChecklist({ ownerUid: uid, token });
    } catch { setMessage('Änderung lokal vorgemerkt; Synchronisierung folgt bei Verbindung.'); }
  };

  const share = async () => {
    const text = visibleItems.map(i => `- [${i.checked ? 'x' : ' '}] ${i.category}: ${i.text}`).join('\n');
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'Date-Checkliste', text });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setMessage('Checkliste in die Zwischenablage kopiert.');
      } else {
        setMessage('Teilen wird von diesem Browser nicht unterstützt.');
      }
    } catch {
      setMessage('Teilen wurde abgebrochen.');
    }
  };

  const progress = useMemo(() => visibleItems.length ? Math.round(visibleItems.filter(i => i.checked).length / visibleItems.length * 100) : 0, [visibleItems]);
  const categories: CheckItem['category'][] = ['Praktisches', 'Outfit & Styling', 'Mindset', 'Gesprächsthemen'];

  return <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 shadow-sm h-full flex flex-col">
    <div className="flex items-start justify-between mb-4"><div><h3 className="font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2"><ListTodo size={18} className="text-emerald-500" />Date-Vorbereitung</h3><p className="text-xs text-stone-500 dark:text-stone-400 mt-1">UID-geschützt und zwischen IndexedDB und Firestore synchronisiert.</p></div><div className="flex items-center gap-2"><button type="button" onClick={() => void share()} disabled={!visibleItems.length} aria-label="Checkliste teilen" className="text-stone-600 dark:text-stone-300 disabled:opacity-40"><Share2 size={15} /></button><span className="text-xs font-semibold px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">{progress}%</span></div></div>
    {message && <p role="status" aria-live="polite" className="text-xs text-stone-500 dark:text-stone-400 mb-3">{message}</p>}
    {loading ? <div className="py-8 text-center text-sm text-stone-500 dark:text-stone-400"><Sparkles className="mx-auto mb-2 text-emerald-500" size={22} />Lade Checkliste …</div> : <div className="space-y-4 overflow-y-auto">{categories.map(category => { const categoryItems = visibleItems.filter(i => i.category === category); if (!categoryItems.length) return null; return <motion.section key={category} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}><h4 className="text-[10px] font-bold text-stone-400 uppercase tracking-wider mb-2">{category}</h4><div className="space-y-2">{categoryItems.map(item => <button type="button" key={item.id} onClick={() => void toggle(item.id)} className="w-full flex items-start gap-2 text-left"><span>{item.checked ? <CheckCircle2 size={16} className="text-emerald-500" /> : <Circle size={16} className="text-stone-300 dark:text-stone-600" />}</span><span className={`text-sm ${item.checked ? 'line-through text-stone-400' : 'text-stone-700 dark:text-stone-300'}`}>{item.text}</span></button>)}</div></motion.section>; })}</div>}
  </div>;
}
