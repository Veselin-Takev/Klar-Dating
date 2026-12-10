import React, { useState } from 'react';
import { Sparkles, ArrowLeft, ArrowRight, Heart } from 'lucide-react';
import { klarStorage } from '../lib/userScopedStorage';
import { useAuth } from '../lib/AuthContext';
import { parseDailyCheckins, type DailyCheckinEntry } from '../lib/storageParsers';

export type { DailyCheckinEntry };

export const DailyCheckinWidget: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const [draftState, setDraftState] = useState<{ uid: string | null; step: number; q1: string; q2: string; completed: boolean }>({
    uid: null,
    step: 0,
    q1: "",
    q2: "",
    completed: false,
  });

  const activeDraft = draftState.uid === activeUid
    ? draftState
    : { uid: activeUid, step: 0, q1: "", q2: "", completed: false };

  const { step, q1, q2, completed: isCompleted } = activeDraft;

  const updateDraft = (patch: Partial<{ step: number; q1: string; q2: string; completed: boolean }>) => {
    setDraftState({
      ...activeDraft,
      ...patch,
      uid: activeUid,
    });
  };

  const handleNext = () => {
    if (step === 0 && q1.trim()) {
      updateDraft({ step: 1 });
    } else if (step === 1 && q2.trim() && !authLoading && activeUid) {
      const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `checkin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const entry: DailyCheckinEntry = {
        id,
        date: new Date().toISOString(),
        feeling: q1.trim(),
        needs: q2.trim(),
      };
      const existing = parseDailyCheckins(klarStorage.getItem('klar_daily_checkins'));
      klarStorage.setItem('klar_daily_checkins', JSON.stringify([entry, ...existing].slice(0, 50)));
      window.dispatchEvent(new Event('klar-daily-checkin-updated'));
      updateDraft({ completed: true });
    }
  };

  if (isCompleted) {
    return (
      <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-2xl p-5 mb-6 text-center">
        <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900/50 text-emerald-500 rounded-full flex items-center justify-center mx-auto mb-3" aria-hidden="true">
          <Heart size={24} />
        </div>
        <h3 className="font-medium text-emerald-900 dark:text-emerald-100 mb-1">Check-in abgeschlossen</h3>
        <p className="text-sm text-emerald-700 dark:text-emerald-300">Gut gemacht! Deine Reflexion wurde in deiner Reflexions-Reise gespeichert.</p>
        <button
          type="button"
          onClick={() => updateDraft({ q1: "", q2: "", step: 0, completed: false })}
          className="mt-4 text-xs font-medium text-emerald-800 dark:text-emerald-200 underline hover:opacity-80"
        >
          Weiteren Check-in eintragen
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 shadow-sm">
      <div className="flex items-center gap-2 mb-4">
        <Sparkles className="text-brand dark:text-brand-light" size={20} aria-hidden="true" />
        <h3 className="font-serif text-lg text-stone-900 dark:text-stone-100">Daily Check-in</h3>
      </div>

      <p className="text-sm text-stone-500 dark:text-stone-400 mb-4">
        Nimm dir einen kurzen Moment, um nach deinem letzten Date oder langen Chat zu reflektieren.
      </p>

      {step === 0 ? (
        <div className="space-y-3 animate-in fade-in slide-in-from-bottom-2">
          <label htmlFor="daily-checkin-q1" className="text-sm font-medium text-stone-900 dark:text-stone-100 block">
            1. Wie hast du dich während des letzten Gesprächs / Dates gefühlt?
          </label>
          <textarea
            id="daily-checkin-q1"
            value={q1}
            onChange={e => updateDraft({ q1: e.target.value })}
            placeholder="z.B. Ich war anfangs nervös, aber dann sehr entspannt..."
            className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 text-stone-900 dark:text-stone-100 min-h-[80px]"
          />
          <button
            type="button"
            onClick={handleNext}
            disabled={!q1.trim()}
            className="flex items-center justify-center gap-2 w-full bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 rounded-xl py-3 text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            Weiter <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="space-y-3 animate-in fade-in slide-in-from-bottom-2">
          <label htmlFor="daily-checkin-q2" className="text-sm font-medium text-stone-900 dark:text-stone-100 block">
            2. Wurden deine Erwartungen / Bedürfnisse erfüllt?
          </label>
          <textarea
            id="daily-checkin-q2"
            value={q2}
            onChange={e => updateDraft({ q2: e.target.value })}
            placeholder="z.B. Ja, wir haben ähnliche Werte..."
            className="w-full bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-700 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 text-stone-900 dark:text-stone-100 min-h-[80px]"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => updateDraft({ step: 0 })}
              className="flex items-center justify-center gap-1 px-4 bg-stone-100 dark:bg-stone-700 text-stone-700 dark:text-stone-200 rounded-xl py-3 text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <ArrowLeft size={16} aria-hidden="true" /> Zurück
            </button>
            <button
              type="button"
              onClick={handleNext}
              disabled={!q2.trim() || authLoading || !activeUid}
              className="flex items-center justify-center gap-2 flex-1 bg-brand dark:bg-brand-light text-white dark:text-stone-900 rounded-xl py-3 text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              Check-in abschließen <Heart size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
