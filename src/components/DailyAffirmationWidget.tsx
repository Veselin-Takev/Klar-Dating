import { useState, useEffect } from 'react';
import { getUserStorageItem, klarStorage } from '../lib/userScopedStorage';
import { Sunrise, Loader2 } from 'lucide-react';
import { askAICoach } from '../lib/api';

function readCachedAffirmation(): string {
  const savedDate = klarStorage.getItem('klar_affirmation_date');
  const savedAffirmation = klarStorage.getItem('klar_daily_affirmation');
  const today = new Date().toDateString();
  return savedDate === today && savedAffirmation ? savedAffirmation : "";
}

function readStoredInterests(): string {
  const savedInterests = getUserStorageItem('userInterests');
  if (!savedInterests) return "Allgemeine Themen";
  try {
    const parsed: unknown = JSON.parse(savedInterests);
    if (Array.isArray(parsed)) {
      const clean = parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
      if (clean.length > 0) return clean.join(", ");
    }
  } catch {
    // Fall back to default topics when storage is corrupted
  }
  return "Allgemeine Themen";
}

export function DailyAffirmationWidget() {
  const [affirmation, setAffirmation] = useState<string>(readCachedAffirmation);
  const [isLoading, setIsLoading] = useState<boolean>(() => !readCachedAffirmation());

  useEffect(() => {
    if (affirmation) return;
    let cancelled = false;

    const fetchAffirmation = async () => {
      const today = new Date().toDateString();
      try {
        const interests = readStoredInterests();
        const prompt = `Erstelle einen kurzen (1-2 Sätze), motivierenden Tipp oder eine Affirmation für den Start in den Tag, um das Selbstvertrauen beim Dating zu stärken. Berücksichtige dabei (falls passend) folgende Interessen des Nutzers: ${interests}. Formuliere es positiv, warmherzig und nicht zu kitschig.`;

        const response = await askAICoach(prompt);
        if (cancelled) return;
        const cleanResponse = response.trim();
        setAffirmation(cleanResponse);
        klarStorage.setItem('klar_affirmation_date', today);
        klarStorage.setItem('klar_daily_affirmation', cleanResponse);
      } catch (e) {
        console.warn("Failed to fetch affirmation", e);
        if (!cancelled) {
          setAffirmation("Du bist großartig, genau so wie du bist. Gehe heute mit einem Lächeln auf andere zu!");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void fetchAffirmation();
    return () => {
      cancelled = true;
    };
  }, [affirmation]);

  return (
    <div className="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 border border-amber-200/50 dark:border-amber-800/50 rounded-2xl p-4 shadow-sm relative overflow-hidden">
      <div className="absolute -right-4 -top-4 w-20 h-20 bg-amber-400/10 dark:bg-amber-400/5 rounded-full blur-2xl pointer-events-none"></div>

      <div className="flex items-center gap-2 mb-2 relative z-10">
        <Sunrise size={18} className="text-amber-500 dark:text-amber-400" />
        <h3 className="font-medium text-amber-900 dark:text-amber-100 text-sm">Dein Start in den Tag</h3>
      </div>

      <div className="relative z-10 min-h-[3rem] flex items-center">
        {isLoading ? (
          <div role="status" aria-live="polite" className="flex items-center gap-2 text-amber-700/60 dark:text-amber-300/60 text-sm">
            <Loader2 size={16} className="animate-spin shrink-0" aria-hidden="true" />
            <span>Bereite Affirmation vor...</span>
          </div>
        ) : (
          <p className="text-sm text-amber-800 dark:text-amber-200/90 font-medium leading-relaxed italic">
            "{affirmation}"
          </p>
        )}
      </div>
    </div>
  );
}
