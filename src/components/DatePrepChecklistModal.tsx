import { useState, useEffect, useId, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useModalAccessibility } from "../lib/useModalAccessibility";
import { motion, AnimatePresence } from "motion/react";
import { X, Sparkles, ListChecks, CheckSquare, Square, Loader2 } from "lucide-react";
import type { Profile } from "../data";
import { askAICoach } from "../lib/api";
import { melde } from "../lib/fehler";

interface PrepTopic {
  id: string;
  text: string;
  checked: boolean;
}

export function DatePrepChecklistModal({
  profile,
  isOpen,
  onClose,
  userInterests
}: {
  profile: Profile;
  isOpen: boolean;
  onClose: () => void;
  userInterests: string[];
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const { dialogRef, onKeyDown } = useModalAccessibility<HTMLDivElement>(onClose, isOpen);
  const [topicsState, setTopicsState] = useState<{ profileId: string; items: PrepTopic[] }>({
    profileId: profile.id,
    items: [],
  });
  const [regenerating, setRegenerating] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const profileInterestsKey = profile.interests.join(", ");
  const userInterestsKey = userInterests.join(", ");
  const firstInterest = profile.interests[0] || "";
  const secondInterest = profile.interests[1] || "";

  const fetchTopicsForProfile = useCallback(async (): Promise<PrepTopic[]> => {
    const buildFallbacks = (): PrepTopic[] => [
      { id: '1', text: t('datePrep.fallbackPlace', { interest: firstInterest || t('datePrep.defaultPlace') }), checked: false },
      { id: '2', text: t('datePrep.fallbackHighlight', { interest: secondInterest || t('datePrep.defaultInterest') }), checked: false },
      { id: '3', text: t('datePrep.fallbackAnecdote'), checked: false },
    ];
    try {
      const prompt = `Generiere 4 interessante und natürliche Gesprächsaufhänger (Icebreaker oder Themen) für ein Date mit ${profile.name}.
Ihre Interessen: ${profileInterestsKey}.
Meine Interessen: ${userInterestsKey}.
Finde gemeinsame Themen oder Dinge, über die man leicht reden kann. Gib nur ein JSON-Array mit Strings zurück.`;

      const response = await askAICoach(prompt);

      let parsedItems: string[] = [];
      try {
        const unfenced = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
        let parsed: unknown;
        try {
          parsed = JSON.parse(unfenced);
        } catch {
          const start = unfenced.indexOf('[');
          const end = unfenced.lastIndexOf(']');
          if (start !== -1 && end > start) {
            parsed = JSON.parse(unfenced.slice(start, end + 1));
          } else {
            throw new Error('No JSON array found');
          }
        }
        if (Array.isArray(parsed)) {
          parsedItems = parsed
            .filter((item): item is string => typeof item === 'string')
            .map(item => item.trim())
            .filter(Boolean);
        }
      } catch {
        parsedItems = response
          .split('\n')
          .map(line => line.trim())
          .filter(line => line.length > 0 && !line.startsWith('```') && !line.includes('[') && !line.includes(']'))
          .map(line => line.replace(/^["'\d.\-*\s]+/, '').replace(/["',]+$/, '').trim())
          .filter(Boolean)
          .slice(0, 4);
      }

      return parsedItems.length > 0
        ? parsedItems.map((text, i) => ({ id: `topic-${i}`, text, checked: false }))
        : buildFallbacks();
    } catch (e) {
      melde("DatePrepChecklistModal", e);
      return buildFallbacks();
    }
  }, [profile.name, profileInterestsKey, userInterestsKey, firstInterest, secondInterest, t]);

  const generateTopics = async () => {
    if (regenerating) return;
    setRegenerating(true);
    const targetProfileId = profile.id;
    const nextItems = await fetchTopicsForProfile();
    if (!mountedRef.current) return;
    setTopicsState({ profileId: targetProfileId, items: nextItems });
    setRegenerating(false);
  };

  const topics = topicsState.profileId === profile.id ? topicsState.items : [];
  const hasTopicsForProfile = topicsState.profileId === profile.id && topicsState.items.length > 0;
  const isLoading = regenerating || (isOpen && !hasTopicsForProfile);

  useEffect(() => {
    if (!isOpen || hasTopicsForProfile) return;
    let cancelled = false;
    const targetProfileId = profile.id;
    void fetchTopicsForProfile().then(nextItems => {
      if (!cancelled) {
        setTopicsState({ profileId: targetProfileId, items: nextItems });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, hasTopicsForProfile, profile.id, fetchTopicsForProfile]);

  const toggleCheck = (id: string) => {
    setTopicsState(prev => ({
      profileId: profile.id,
      items: (prev.profileId === profile.id ? prev.items : []).map(item =>
        item.id === id ? { ...item, checked: !item.checked } : item
      ),
    }));
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/60"
            aria-hidden="true"
            onClick={onClose}
          />
          <motion.div
            ref={dialogRef}
            onKeyDown={onKeyDown}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-busy={isLoading}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="relative w-full max-w-sm bg-white dark:bg-stone-800 rounded-3xl shadow-md overflow-hidden flex flex-col"
          >
            <div className="p-5 border-b border-stone-100 dark:border-stone-700 flex justify-between items-center bg-brand/5 dark:bg-brand-light/5">
              <div className="flex items-center gap-2 text-brand dark:text-brand-light">
                <ListChecks size={20} />
                <h2 id={titleId} className="font-bold">{t('datePrep.title')}</h2>
              </div>
              <button
                type="button"
                aria-label={t('datePrep.close')}
                onClick={onClose}
                className="min-h-11 min-w-11 flex items-center justify-center text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5">
              <p className="text-sm text-stone-600 dark:text-stone-300 mb-4">{t('datePrep.description', { name: profile.name })}</p>

              {isLoading ? (
                <div className="flex flex-col items-center justify-center py-8 text-stone-500" role="status" aria-live="polite">
                  <Loader2 size={24} className="animate-spin text-brand dark:text-brand-light mb-2" aria-hidden="true" />
                  <span className="text-sm font-medium">{t('datePrep.loading')}</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {(topics || []).map(topic => (
                    <button
                      type="button"
                      key={topic.id}
                      aria-pressed={topic.checked}
                      onClick={() => toggleCheck(topic.id)}
                      className={`w-full flex items-start gap-3 p-3 rounded-xl border text-left transition-colors ${
                        topic.checked
                          ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800'
                          : 'bg-stone-50 dark:bg-stone-800/50 border-stone-200 dark:border-stone-700'
                      }`}
                    >
                      {topic.checked
                        ? <CheckSquare size={18} className="text-emerald-700 dark:text-emerald-400 mt-0.5" aria-hidden="true" />
                        : <Square size={18} className="text-stone-500 dark:text-stone-300 mt-0.5" aria-hidden="true" />
                      }
                      <span className={`text-sm ${topic.checked ? 'text-emerald-700 dark:text-emerald-400 line-through opacity-70' : 'text-stone-700 dark:text-stone-300'}`}>
                        {topic.text}
                      </span>
                    </button>
                  ))}

                  <div className="pt-4 flex justify-center">
                    <button
                      type="button"
                      disabled={regenerating}
                      onClick={() => void generateTopics()}
                      className="text-xs font-semibold text-brand dark:text-brand-light flex items-center gap-1.5 hover:opacity-80 transition-opacity disabled:opacity-50"
                    >
                      <Sparkles size={14} aria-hidden="true" /> {t('datePrep.regenerate')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
