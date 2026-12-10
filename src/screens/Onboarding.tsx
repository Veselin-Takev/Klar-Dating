import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { OnboardingMusic } from '../components/OnboardingMusic';
import type { UserMusicPreferences } from '../types/user';

const INTEREST_OPTIONS = [
  'Vegan',
  'Oktoberfest',
  'Kochen',
  'Sport',
  'Kultur',
  'Reisen',
  'Musik',
] as const;

export interface OnboardingPayload {
  interests: string[];
  musicPreferences?: UserMusicPreferences;
}

export interface OnboardingProps {
  onComplete: (data: OnboardingPayload) => Promise<void> | void;
}

export default function Onboarding({ onComplete }: OnboardingProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [interests, setInterests] = useState<string[]>([]);
  const [musicPreferences, setMusicPreferences] = useState<UserMusicPreferences>({
    genres: [],
    concertGoer: false,
    playingInstrument: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const toggleInterest = (interest: string) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((item) => item !== interest) : [...prev, interest],
    );
  };

  const finish = async (music: UserMusicPreferences) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await onComplete({ interests, musicPreferences: music });
    } catch {
      if (mountedRef.current) {
        setError(t('onboarding.saveFailed'));
        setSaving(false);
      }
    }
  };

  return (
    <main className="klar-page min-h-[100dvh] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg klar-card p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between text-xs text-muted">
          <span className="inline-flex items-center gap-1.5 font-medium text-accent">
            <Sparkles size={14} aria-hidden="true" />
            Klar
          </span>
          <span>{t('onboarding.step', { step, total: 3 })}</span>
        </div>

        <div
          role="progressbar"
          aria-label={t('onboarding.progress')}
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={3}
          className="h-1.5 w-full rounded-full bg-line overflow-hidden"
        >
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: `${(step / 3) * 100}%` }}
          />
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-sm text-warn">
            {error}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <h1 className="text-2xl font-semibold text-ink">{t('onboarding.title')}</h1>
            <p className="text-sm text-muted">{t('onboarding.intro')}</p>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="w-full min-h-12 rounded-xl bg-accent text-on-accent font-medium cursor-pointer"
            >
              {t('onboarding.start')}
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-ink">{t('onboarding.interestsTitle')}</h1>
              <p className="text-sm text-muted mt-1">{t('onboarding.interestsHint')}</p>
            </div>
            <div role="group" aria-label={t('onboarding.interestsLabel')} className="flex flex-wrap gap-2.5">
              {INTEREST_OPTIONS.map((item) => {
                const selected = interests.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleInterest(item)}
                    className={`min-h-11 px-4 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-accent text-on-accent border-accent'
                        : 'bg-canvas text-ink border-line-ui hover:bg-accent-quiet'
                    }`}
                  >
                    {selected && <Check size={14} aria-hidden="true" />}
                    <span>{t(`onboarding.interests.${item}`, item)}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={interests.length === 0}
              onClick={() => setStep(3)}
              className="w-full min-h-12 rounded-xl bg-accent text-on-accent font-medium disabled:opacity-40 cursor-pointer"
            >
              {t('onboarding.next')}
            </button>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <OnboardingMusic
              initialPreferences={musicPreferences}
              onBack={() => setStep(2)}
              onComplete={(prefs) => {
                setMusicPreferences(prefs);
                void finish(prefs);
              }}
            />
            {saving && (
              <p role="status" className="text-sm text-muted text-center">
                {t('onboarding.savingStatus')}
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
