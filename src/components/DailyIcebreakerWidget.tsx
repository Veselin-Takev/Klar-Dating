import { klarStorage } from '../lib/userScopedStorage';
import { authFetch } from '../lib/authFetch';
import { useState, useEffect, useMemo, useRef } from "react";
import { MessageCircleHeart, Sparkles, Copy, Check, Bookmark } from 'lucide-react';
import { motion } from "motion/react";
import { useAuth } from '../lib/AuthContext';

export const SAVED_ICEBREAKERS_CHANGED_EVENT = 'klar_saved_icebreakers_changed';

interface DailyIcebreakerWidgetProps {
  userInterests: string[];
  matchesInterests: string[];
}

function readCachedIcebreakers(): string[] {
  const cached = klarStorage.getItem("klar_daily_icebreakers");
  const cacheTime = klarStorage.getItem("klar_daily_icebreakers_time");
  const parsedTime = cacheTime ? Number.parseInt(cacheTime, 10) : NaN;
  const isCacheValid = Boolean(cached) && Number.isFinite(parsedTime) && (Date.now() - parsedTime) < 24 * 60 * 60 * 1000;
  if (!isCacheValid || !cached) return [];
  try {
    const parsed: unknown = JSON.parse(cached);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function readSavedIcebreakers(): { items: string[]; error: string | null } {
  const stored = klarStorage.getItem("klar_saved_icebreakers");
  if (!stored) return { items: [], error: null };
  try {
    const parsed: unknown = JSON.parse(stored);
    return {
      items: Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [],
      error: null,
    };
  } catch (e) {
    console.warn(e);
    return { items: [], error: "Fehler beim Laden/Verarbeiten der Daten." };
  }
}

export function DailyIcebreakerWidget({ userInterests, matchesInterests }: DailyIcebreakerWidgetProps) {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [storageTick, setStorageTick] = useState(0);
  const [copyErrorState, setCopyErrorState] = useState<{ uid: string | null; message: string } | null>(null);
  const [fetchedState, setFetchedState] = useState<{ uid: string | null; items: string[] } | null>(null);
  const [loadingUid, setLoadingUid] = useState<string | null>(null);
  const [errorUid, setErrorUid] = useState<string | null>(null);
  const [copiedState, setCopiedState] = useState<{ uid: string | null; index: number } | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const syncSaved = () => setStorageTick(prev => prev + 1);
    window.addEventListener(SAVED_ICEBREAKERS_CHANGED_EVENT, syncSaved);
    window.addEventListener('storage', syncSaved);
    return () => {
      window.removeEventListener(SAVED_ICEBREAKERS_CHANGED_EVENT, syncSaved);
      window.removeEventListener('storage', syncSaved);
    };
  }, [activeUid, authLoading]);

  const savedState = useMemo(() => {
    if (authLoading || !activeUid) return { items: [] as string[], error: null };
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return readSavedIcebreakers();
  }, [activeUid, authLoading, storageTick]);

  const cachedIcebreakers = useMemo(() => {
    if (authLoading || !activeUid) return [] as string[];
    const tickSnapshot = storageTick;
    void tickSnapshot;
    return readCachedIcebreakers();
  }, [activeUid, authLoading, storageTick]);

  const savedIcebreakers = savedState.items;
  const icebreakers = fetchedState && fetchedState.uid === activeUid && fetchedState.items.length > 0
    ? fetchedState.items
    : cachedIcebreakers;
  const isLoading = loadingUid !== null && loadingUid === activeUid;
  const error = errorUid !== null && errorUid === activeUid;
  const copiedIndex = copiedState && copiedState.uid === activeUid ? copiedState.index : null;
  const uiError = (copyErrorState && copyErrorState.uid === activeUid ? copyErrorState.message : null) ?? savedState.error;

  const saveIcebreaker = (e: React.MouseEvent, text: string) => {
    e.stopPropagation();
    if (authLoading || !activeUid) return;
    const updated = savedIcebreakers.includes(text)
      ? savedIcebreakers.filter(t => t !== text)
      : [text, ...savedIcebreakers];
    klarStorage.setItem('klar_saved_icebreakers', JSON.stringify(updated));
    setStorageTick(prev => prev + 1);
    window.dispatchEvent(new Event(SAVED_ICEBREAKERS_CHANGED_EVENT));
  };

  const userInterestsKey = userInterests.join('|');
  const matchesInterestsKey = matchesInterests.join('|');

  useEffect(() => {
    if (authLoading || !activeUid) return;
    const cached = readCachedIcebreakers();
    if (cached.length > 0) {
      return;
    }

    let active = true;
    const requestUid = activeUid;
    const uList = userInterestsKey ? userInterestsKey.split('|') : [];
    const mList = matchesInterestsKey ? matchesInterestsKey.split('|') : [];

    void (async () => {
      setLoadingUid(requestUid);
      setErrorUid(current => (current === requestUid ? null : current));
      try {
        const res = await authFetch("/api/daily-icebreakers", {
          method: "POST",
          body: JSON.stringify({ userInterests: uList, matchesInterests: mList })
        });

        if (!res.ok) throw new Error("Failed to fetch");
        const data = await res.text().then(text => text ? JSON.parse(text) : {});
        const nextItems = Array.isArray(data?.icebreakers)
          ? data.icebreakers.filter((item: unknown): item is string => typeof item === "string" && item.trim().length > 0)
          : [];
        if (!active) return;
        setFetchedState({ uid: requestUid, items: nextItems });
        if (nextItems.length > 0) {
          klarStorage.setItem("klar_daily_icebreakers", JSON.stringify(nextItems));
          klarStorage.setItem("klar_daily_icebreakers_time", Date.now().toString());
        }
      } catch (e) {
        if (!active) return;
        console.warn("Failed to load daily icebreakers", e);
        setErrorUid(requestUid);
      } finally {
        if (active) {
          setLoadingUid(current => (current === requestUid ? null : current));
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [activeUid, authLoading, userInterestsKey, matchesInterestsKey]);

  const copyToClipboard = (text: string, index: number) => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setCopyErrorState({ uid: activeUid, message: "Kopieren in die Zwischenablage nicht möglich." });
      return;
    }
    const copyUid = activeUid;
    void navigator.clipboard.writeText(text).then(() => {
      if (!mountedRef.current) return;
      setCopyErrorState(null);
      setCopiedState({ uid: copyUid, index });
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current) return;
        setCopiedState(current => (current?.uid === copyUid && current?.index === index ? null : current));
        copyTimerRef.current = null;
      }, 2000);
    }).catch(() => {
      if (mountedRef.current) {
        setCopyErrorState({ uid: copyUid, message: "Kopieren in die Zwischenablage nicht möglich." });
      }
    });
  };

  if (error && icebreakers.length === 0) return null;

  return (
    <div className="bg-white dark:bg-stone-800 rounded-3xl p-5 border border-stone-200 dark:border-stone-700 shadow-sm relative overflow-hidden">
      {uiError && <div role="alert" className="p-3 mb-4 text-sm text-red-700 bg-red-100 rounded-xl border border-red-200">{uiError}</div>}

      <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/5 rounded-bl-full -z-10" />

      <div className="flex items-center gap-2 mb-4">
        <div className="p-2 bg-indigo-100 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-xl">
          <MessageCircleHeart size={20} aria-hidden="true" />
        </div>
        <div>
          <h3 className="font-serif font-medium text-lg text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
            Tägliche Icebreaker
            <Sparkles size={14} className="text-indigo-500" aria-hidden="true" />
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">Fragen für den perfekten Einstieg</p>
        </div>
      </div>

      {isLoading && icebreakers.length === 0 ? (
        <div className="space-y-3 ">
          <div className="h-12 bg-stone-100 dark:bg-stone-700 rounded-xl w-full" />
          <div className="h-12 bg-stone-100 dark:bg-stone-700 rounded-xl w-full" />
          <div className="h-12 bg-stone-100 dark:bg-stone-700 rounded-xl w-full" />
        </div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col gap-2"
        >
          {icebreakers.map((question, i) => (
            <div
              key={i}
              className="group flex items-start gap-3 p-3 bg-stone-50 dark:bg-stone-800/50 hover:bg-stone-100 dark:hover:bg-stone-800 rounded-xl border border-stone-100 dark:border-stone-700/50 transition-colors"
            >
              <button
                type="button"
                onClick={() => copyToClipboard(question, i)}
                className="text-left text-sm text-stone-700 dark:text-stone-300 flex-1 leading-snug font-medium cursor-pointer"
              >
                "{question}"
              </button>

              <div className="flex gap-1 shrink-0">
                <button
                  type="button"
                  aria-pressed={savedIcebreakers.includes(question)}
                  onClick={(e) => saveIcebreaker(e, question)}
                  className={`p-1.5 rounded-lg transition-colors ${savedIcebreakers.includes(question) ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400' : 'bg-white dark:bg-stone-700 text-stone-400 hover:text-amber-500 border border-stone-200 dark:border-stone-600'}`}
                  title="Speichern für später"
                  aria-label="Speichern für später"
                >
                  <Bookmark size={14} className={savedIcebreakers.includes(question) ? 'fill-current' : ''} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => copyToClipboard(question, i)}
                  className={`p-1.5 rounded-lg transition-colors ${copiedIndex === i ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400' : 'bg-white dark:bg-stone-700 text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 border border-stone-200 dark:border-stone-600'}`}
                  title="Kopieren"
                  aria-label="Kopieren"
                >
                  {copiedIndex === i ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                </button>
              </div>

            </div>
          ))}
        </motion.div>
      )}
    </div>
  );
}
