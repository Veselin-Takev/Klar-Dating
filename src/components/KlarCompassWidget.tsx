import { klarStorage } from '../lib/userScopedStorage';
import { authFetch } from '../lib/authFetch';
import { useState, useEffect, useMemo } from "react";
import { Compass, Sparkles, Target, Heart } from "lucide-react";
import { motion } from "motion/react";

interface KlarCompassWidgetProps {
  userInterests: string[];
}

interface CompassData {
  topTraits: string[];
  complementaryInterests: string[];
  focusAdvice: string;
}

const COMPASS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function readCachedCompass(interestsKey: string): CompassData | null {
  const cached = klarStorage.getItem("klar_compass_data");
  const cacheTime = klarStorage.getItem("klar_compass_time");
  const cacheKey = klarStorage.getItem("klar_compass_key");
  if (!cached || !cacheTime) return null;
  if (cacheKey !== null && cacheKey !== interestsKey) return null;
  const parsedTime = Number.parseInt(cacheTime, 10);
  if (!Number.isFinite(parsedTime) || Date.now() - parsedTime >= COMPASS_CACHE_TTL_MS) return null;
  try {
    const parsed: unknown = JSON.parse(cached);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as CompassData).focusAdvice === "string"
    ) {
      const candidate = parsed as CompassData;
      return {
        topTraits: Array.isArray(candidate.topTraits) ? candidate.topTraits : [],
        complementaryInterests: Array.isArray(candidate.complementaryInterests) ? candidate.complementaryInterests : [],
        focusAdvice: candidate.focusAdvice,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function KlarCompassWidget({ userInterests }: KlarCompassWidgetProps) {
  const interestsKey = userInterests.join('|');
  const cachedCompass = useMemo(() => readCachedCompass(interestsKey), [interestsKey]);
  const [compassState, setCompassState] = useState<{ key: string; data: CompassData } | null>(() =>
    cachedCompass ? { key: interestsKey, data: cachedCompass } : null
  );
  const [loadedKey, setLoadedKey] = useState<string | null>(() => (cachedCompass ? interestsKey : null));
  const [error, setError] = useState(false);

  const compassData = compassState?.key === interestsKey ? compassState.data : cachedCompass;
  const isLoading = !error && loadedKey !== interestsKey && !compassData;

  useEffect(() => {
    let active = true;
    if (cachedCompass) {
      return () => { active = false; };
    }

    const fetchCompass = async () => {
      try {
        const savedBio = klarStorage.getItem("userBio") || "";
        const res = await authFetch("/api/klar-compass", {
          method: "POST",
          body: JSON.stringify({
            userInterests: interestsKey ? interestsKey.split('|') : [],
            userBio: savedBio,
          }),
        });

        if (!res.ok) throw new Error("Failed to fetch");
        const text = await res.text();
        const data = text ? (JSON.parse(text) as CompassData) : null;
        if (!active) return;
        if (data && typeof data.focusAdvice === "string") {
          setCompassState({ key: interestsKey, data });
          setError(false);
          klarStorage.setItem("klar_compass_data", JSON.stringify(data));
          klarStorage.setItem("klar_compass_time", Date.now().toString());
          klarStorage.setItem("klar_compass_key", interestsKey);
        } else {
          setError(true);
        }
      } catch (e) {
        console.warn("Failed to load compass", e);
        if (active) setError(true);
      } finally {
        if (active) setLoadedKey(interestsKey);
      }
    };

    void fetchCompass();
    return () => { active = false; };
  }, [interestsKey, cachedCompass]);

  if (error && !compassData) return null;

  return (
    <div className="bg-white dark:bg-stone-800 rounded-3xl p-5 border border-stone-200 dark:border-stone-700 shadow-sm relative overflow-hidden">
      <div className="absolute top-0 right-0 w-32 h-32 bg-brand/5 dark:bg-brand-light/5 rounded-bl-full -z-10" />

      <div className="flex items-center gap-2 mb-4">
        <div className="p-2 bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light rounded-xl">
          <Compass size={20} />
        </div>
        <div>
          <h3 className="font-serif font-medium text-lg text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
            Klar-Kompass
            <Sparkles size={14} className="text-brand dark:text-brand-light" />
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">Dein Fokus für Qualitäts-Verbindungen</p>
        </div>
      </div>

      {isLoading && !compassData ? (
        <div className="space-y-4 ">
          <div className="h-4 bg-stone-100 dark:bg-stone-800 rounded w-3/4" />
          <div className="h-20 bg-stone-100 dark:bg-stone-800 rounded-xl" />
        </div>
      ) : compassData ? (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-4"
        >
          <p className="text-sm text-stone-700 dark:text-stone-300 italic border-l-2 border-brand/30 pl-3 py-1">
            "{compassData.focusAdvice}"
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-stone-50 dark:bg-stone-800/50 p-3 rounded-xl border border-stone-100 dark:border-stone-700">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100 mb-2 uppercase tracking-wide">
                <Target size={14} className="text-brand" />
                Passende Werte
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(compassData.topTraits || []).map((trait, i) => (
                  <span key={i} className="text-[11px] px-2 py-1 bg-white dark:bg-stone-700 border border-stone-200 dark:border-stone-600 rounded-md text-stone-700 dark:text-stone-300">
                    {trait}
                  </span>
                ))}
              </div>
            </div>

            <div className="bg-stone-50 dark:bg-stone-800/50 p-3 rounded-xl border border-stone-100 dark:border-stone-700">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100 mb-2 uppercase tracking-wide">
                <Heart size={14} className="text-rose-500" />
                Ergänzende Interessen
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(compassData.complementaryInterests || []).map((interest, i) => (
                  <span key={i} className="text-[11px] px-2 py-1 bg-white dark:bg-stone-700 border border-stone-200 dark:border-stone-600 rounded-md text-stone-700 dark:text-stone-300">
                    {interest}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      ) : null}
    </div>
  );
}
