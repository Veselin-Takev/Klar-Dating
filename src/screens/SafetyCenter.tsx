import { Shield, Lock, EyeOff, PhoneCall } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BackNavigation } from '../components/BackNavigation';

const SAFETY_TIPS = [
  {
    icon: Shield,
    titleKey: 'safetyCenter.tips.publicPlacesTitle',
    descriptionKey: 'safetyCenter.tips.publicPlacesBody',
  },
  {
    icon: Lock,
    titleKey: 'safetyCenter.tips.protectDataTitle',
    descriptionKey: 'safetyCenter.tips.protectDataBody',
  },
  {
    icon: EyeOff,
    titleKey: 'safetyCenter.tips.respectBoundariesTitle',
    descriptionKey: 'safetyCenter.tips.respectBoundariesBody',
  },
] as const;

export default function SafetyCenter() {
  const { t } = useTranslation();

  return (
    <div className="klar-page max-w-2xl mx-auto p-4 sm:p-6 space-y-6 pb-24">
      <div className="flex items-center gap-3">
        <BackNavigation fallback="/profile" />
        <h1 className="text-2xl font-semibold text-ink">{t('profileSafety.safetyCenter')}</h1>
      </div>

      <section className="space-y-3">
        {SAFETY_TIPS.map((tip) => {
          const Icon = tip.icon;
          return (
            <article key={tip.titleKey} className="klar-card p-5 flex items-start gap-4">
              <div className="p-2.5 rounded-xl bg-accent-quiet text-accent shrink-0">
                <Icon size={20} aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-ink">{t(tip.titleKey)}</h2>
                <p className="text-sm text-muted">{t(tip.descriptionKey)}</p>
              </div>
            </article>
          );
        })}
      </section>

      <section className="klar-card p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PhoneCall size={18} className="text-accent shrink-0" aria-hidden="true" />
          <p className="text-sm text-ink">
            {t('safetyCenter.identityCta')}
          </p>
        </div>
        <Link to="/verifizierung" className="text-sm font-medium text-accent underline shrink-0">
          {t('safetyCenter.verificationLink')}
        </Link>
      </section>
    </div>
  );
}
