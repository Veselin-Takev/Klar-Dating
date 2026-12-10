import { klarStorage } from '../lib/userScopedStorage';
import React, { useState, useEffect, useRef } from 'react';
// ENTFERNT 11.08.2026: Sun, Moon, Monitor, Palette — sie gehoerten zum
// doppelten Theme-Block, siehe unten.
import { Vibrate, Volume2, RotateCcw, Play } from 'lucide-react';
import { triggerHaptic } from '../lib/haptics';

function loadInitialIntensity(): number {
  const storedIntensity = klarStorage.getItem('klar_haptic_intensity');
  if (storedIntensity === null) return 100;
  const parsed = parseInt(storedIntensity, 10);
  if (!Number.isFinite(parsed)) return 100;
  return Math.min(100, Math.max(0, parsed));
}

function loadInitialPattern(): string {
  const storedPattern = klarStorage.getItem('klar_haptic_pattern');
  if (storedPattern === 'soft' || storedPattern === 'medium' || storedPattern === 'strong') {
    return storedPattern;
  }
  return 'medium';
}

export const HapticSettings: React.FC = () => {
  const [intensity, setIntensity] = useState<number>(loadInitialIntensity);
  const [isEnabled, setIsEnabled] = useState<boolean>(() => {
    const storedEnabled = klarStorage.getItem('klar_haptic_enabled');
    return storedEnabled !== null ? storedEnabled === 'true' : true;
  });
  const [patternType, setPatternType] = useState<string>(loadInitialPattern);
  const [isTesting, setIsTesting] = useState(false);
  const patternTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const testTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (patternTimerRef.current) clearTimeout(patternTimerRef.current);
      if (testTimerRef.current) clearTimeout(testTimerRef.current);
    };
  }, []);

  const handleIntensityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const parsed = parseInt(e.target.value, 10);
    const val = Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 50;
    setIntensity(val);
    klarStorage.setItem('klar_haptic_intensity', val.toString());
  };

  const toggleEnabled = () => {
    const newVal = !isEnabled;
    setIsEnabled(newVal);
    klarStorage.setItem('klar_haptic_enabled', newVal.toString());
  };

  const handlePatternChange = (type: string) => {
    setPatternType(type);
    klarStorage.setItem('klar_haptic_pattern', type);
    if (patternTimerRef.current) clearTimeout(patternTimerRef.current);
    patternTimerRef.current = setTimeout(() => {
      triggerHaptic('LIGHT_TAP');
    }, 100);
  };

  const resetToDefault = () => {
    setIntensity(50);
    setIsEnabled(true);
    setPatternType('medium');
    klarStorage.setItem('klar_haptic_intensity', '50');
    klarStorage.setItem('klar_haptic_enabled', 'true');
    klarStorage.setItem('klar_haptic_pattern', 'medium');
  };

  const testVibration = () => {
    triggerHaptic('LIGHT_TAP');
    setIsTesting(true);
    if (testTimerRef.current) clearTimeout(testTimerRef.current);
    testTimerRef.current = setTimeout(() => setIsTesting(false), 200);
  };

  return (
    <div className="bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-brand/10 dark:bg-brand-light/10 text-brand dark:text-brand-light rounded-full flex items-center justify-center">
            <Vibrate size={20} />
          </div>
          <div>
            <h3 className="font-serif text-lg text-stone-900 dark:text-stone-100">Haptisches Feedback</h3>
            <p className="text-xs text-stone-500 dark:text-stone-400">Vibration für Aktionen</p>
          </div>
        </div>
        {/* BEFUND 12.08.2026: Dieser Schalter bestand nur aus zwei
            farbigen Flaechen — kein Text, kein Symbol, keine Beschriftung.
            Vorgelesen wurde „Schaltflaeche", und ob das Feedback an oder
            aus ist, war nicht zu erfahren. `aria-pressed` sagt den Zustand,
            `aria-label` sagt, worum es geht. */}
        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-label="Haptisches Feedback"
          onClick={toggleEnabled}
          className={`w-12 h-6 rounded-full transition-colors relative ${isEnabled ? 'bg-brand dark:bg-brand-light' : 'bg-stone-200 dark:bg-stone-700'}`}
        >
          <div className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${isEnabled ? 'translate-x-6' : 'translate-x-0'}`}></div>
        </button>
      </div>

      {isEnabled && (
        <>
          <div className="mb-6">
            <label htmlFor="haptic-pattern" className="block text-sm text-stone-700 dark:text-stone-300 mb-3 font-medium">Muster</label>
            <div className="flex gap-2">
              <select
                id="haptic-pattern"
                value={patternType}
                onChange={(e) => handlePatternChange(e.target.value)}
                className="w-full bg-stone-100 dark:bg-stone-800 border-none text-stone-700 dark:text-stone-300 rounded-xl py-2 px-3 text-sm font-medium focus:ring-2 focus:ring-brand focus:outline-none appearance-none"
              >
                <option value="soft">Soft</option>
                <option value="medium">Medium</option>
                <option value="strong">Strong</option>
              </select>
            </div>
          </div>

          <div className="mb-6">
            <label htmlFor="haptic-intensity" className="block text-sm text-stone-700 dark:text-stone-300 mb-3 font-medium">Intensität</label>
            <div className="flex items-center gap-4">
              <Volume2 size={16} className="text-stone-400 shrink-0 opacity-50" />
              <input
                id="haptic-intensity"
                type="range"
                min="0"
                max="100"
                step="10"
                value={intensity}
                onChange={handleIntensityChange}
                className="w-full h-2 bg-stone-200 dark:bg-stone-700 rounded-lg appearance-none cursor-pointer accent-brand dark:accent-brand-light"
              />
              <Vibrate size={20} className="text-stone-500 shrink-0" />
            </div>
            <div className="flex justify-between mt-2 text-[10px] text-stone-400 font-medium">
              <span>Aus</span>
              <span>Mittel</span>
              <span>Max</span>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={testVibration}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-brand dark:bg-brand-light text-white rounded-xl font-medium hover:opacity-90 transition-opacity text-sm"
            >
              <Play size={16} className={`transition-transform duration-200 ${isTesting ? 'scale-150' : 'scale-100'}`} />
              Test Vibration
            </button>
            <button
              onClick={resetToDefault}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-xl font-medium hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors text-sm"
            >
              <RotateCcw size={16} />
              Reset to Default
            </button>
          </div>
        </>
      )}

      {/* ENTFERNT 11.08.2026 — der Abschnitt "Theme Settings".
          Er war die zweite von drei Hell/Dunkel/System-Wahlen auf dieser
          Seite und schrieb in den falschen Speicherschluessel. Begruendung
          ausfuehrlich oben im Kopf dieser Datei. */}

    </div>
  );
};
