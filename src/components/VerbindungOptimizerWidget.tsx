import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useRef } from "react";
import { Sparkles, Map, Loader2 } from "lucide-react";
import { motion } from "motion/react";
import type { Profile } from "../data";
import { authFetch } from "../lib/authFetch";
import { useAuth } from "../lib/AuthContext";
import { melde } from "../lib/fehler";

interface VerbindungOptimizerWidgetProps {
  userInterests: string[];
  profile: Profile;
}

interface DateConcept {
  title: string;
  description: string;
  tag: string;
}

function sanitizeConcepts(raw: unknown): DateConcept[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is DateConcept => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const rec = item as Record<string, unknown>;
    return (
      typeof rec.title === "string" &&
      typeof rec.description === "string" &&
      typeof rec.tag === "string"
    );
  });
}

interface ScopedOptimizerState {
  scopeKey: string;
  ideas: DateConcept[] | null;
  error: string | null;
  loading: boolean;
}

export function VerbindungOptimizerWidget({ userInterests, profile }: VerbindungOptimizerWidgetProps) {
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const scopeKey = `${activeUid ?? 'anon'}:${profile.id}`;
  const [scopedState, setScopedState] = useState<ScopedOptimizerState | null>(null);
  const mountedRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [scopeKey]);

  const activeState = scopedState && scopedState.scopeKey === scopeKey ? scopedState : null;
  const ideas = activeState?.ideas ?? null;
  const isLoading = activeState?.loading ?? false;
  const error = activeState?.error ?? null;

  const fetchDateIdeas = async () => {
    if (isLoading) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestScope = scopeKey;

    setScopedState({ scopeKey: requestScope, ideas: null, error: null, loading: true });
    try {
      const likedInterestsRaw = !authLoading && activeUid ? klarStorage.getItem('klar_interactions_like') : null;
      let likedInterests: string[] = [];
      if (likedInterestsRaw) {
        try {
          const parsed: unknown = JSON.parse(likedInterestsRaw);
          if (Array.isArray(parsed)) {
            likedInterests = parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
          }
        } catch {
          likedInterests = [];
        }
      }
      const interactionSummary = likedInterests.length > 0
        ? `Der Nutzer hat in der Vergangenheit häufig Profile mit diesen Interessen positiv ausgewählt: ${likedInterests.slice(-5).join(', ')}`
        : "Noch keine Kontakt-Historie.";

      const res = await authFetch("/api/verbindung-optimizer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userInterests,
          targetProfile: profile,
          pastInteractions: interactionSummary
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorData = await res.text().then(text => text ? JSON.parse(text) : {}).catch(() => ({})) as { error?: unknown };
        throw new Error(typeof errorData.error === "string" && errorData.error ? errorData.error : "Fehler beim Laden der Date-Ideen.");
      }

      const text = await res.text();
      const data: unknown = text ? JSON.parse(text) : {};
      const concepts =
        data && typeof data === "object" && !Array.isArray(data)
          ? sanitizeConcepts((data as Record<string, unknown>).concepts)
          : [];
      if (concepts.length === 0) {
        throw new Error("Keine Date-Konzepte erhalten.");
      }
      if (mountedRef.current && abortControllerRef.current === controller) {
        setScopedState({ scopeKey: requestScope, ideas: concepts, error: null, loading: false });
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
      melde("VerbindungOptimizerWidget", e);
      if (mountedRef.current && abortControllerRef.current === controller) {
        setScopedState({
          scopeKey: requestScope,
          ideas: null,
          error: e instanceof Error ? e.message : "Date-Ideen konnten leider nicht geladen werden.",
          loading: false,
        });
      }
    }
  };

  return (
    <div className="mt-8 mb-4">
      <h3 className="text-lg font-medium text-stone-900 dark:text-stone-100 mb-3 border-b border-stone-200 dark:border-stone-700 pb-2 flex items-center gap-2">
        <Map size={18} className="text-brand dark:text-brand-light" />
        Verbindung-Optimierer (Date-Ideen)
      </h3>

      {!ideas && !isLoading && !error && (
        <button
          type="button"
          onClick={fetchDateIdeas}
          className="w-full py-4 bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-300 rounded-xl flex items-center justify-center gap-2 transition-all font-medium border border-stone-200 dark:border-stone-700"
        >
          <Sparkles size={18} className="text-brand dark:text-brand-light" />
          Kreative Date-Konzepte generieren
        </button>
      )}

      {isLoading && (
        <div role="status" aria-live="polite" className="w-full py-8 flex flex-col items-center justify-center text-stone-500 gap-3 border border-stone-100 dark:border-stone-700 rounded-xl">
          <Loader2 size={24} className="animate-spin text-brand dark:text-brand-light" aria-hidden="true" />
          <span className="text-sm">Analysiere Profile und generiere Ideen...</span>
        </div>
      )}

      {error && (
        <div role="alert" className="p-4 bg-rose-50 dark:bg-rose-900/10 text-rose-600 dark:text-rose-400 rounded-xl text-sm border border-rose-100 dark:border-rose-900/30">
          {error}
        </div>
      )}

      {ideas && (
        <div className="space-y-3">
          {ideas.map((idea, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.1 }}
              className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-4 shadow-sm relative overflow-hidden group"
            >
              <div className="absolute top-0 right-0 p-3">
                <span className="text-[10px] uppercase font-bold text-brand dark:text-brand-light bg-brand/10 dark:bg-brand-light/10 px-2 py-1 rounded-full">
                  {idea.tag}
                </span>
              </div>
              <h4 className="font-semibold text-stone-900 dark:text-stone-100 mb-1 pr-16">{idea.title}</h4>
              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">{idea.description}</p>
            </motion.div>
          ))}

          <button
            type="button"
            onClick={fetchDateIdeas}
            className="w-full mt-2 py-2.5 text-sm text-stone-500 hover:text-stone-700 dark:hover:text-stone-300 font-medium transition-colors"
          >
            Neue Vorschläge generieren
          </button>
        </div>
      )}
    </div>
  );
}
