import { HeartHandshake, MessageCircle, Compass, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

const GUIDES = [
  {
    icon: Compass,
    titleKey: 'tipsScreen.guides.honestProfilesTitle',
    bodyKey: 'tipsScreen.guides.honestProfilesBody',
  },
  {
    icon: MessageCircle,
    titleKey: 'tipsScreen.guides.firstMessageTitle',
    bodyKey: 'tipsScreen.guides.firstMessageBody',
  },
  {
    icon: HeartHandshake,
    titleKey: 'tipsScreen.guides.mindfulPaceTitle',
    bodyKey: 'tipsScreen.guides.mindfulPaceBody',
  },
] as const;

export default function Tips() {
  const { t } = useTranslation();

  return (
    <div className="klar-page max-w-2xl mx-auto p-4 sm:p-6 space-y-6 pb-24">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-ink">{t('bottomNav.tips')}</h1>
        <p className="text-sm text-muted">
          {t('tipsScreen.subtitle')}
        </p>
      </header>

      <section className="space-y-3">
        {GUIDES.map((guide) => {
          const Icon = guide.icon;
          return (
            <article key={guide.titleKey} className="klar-card p-5 flex items-start gap-4">
              <div className="p-2.5 rounded-xl bg-accent-quiet text-accent shrink-0">
                <Icon size={20} aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-ink">{t(guide.titleKey)}</h2>
                <p className="text-sm text-muted">{t(guide.bodyKey)}</p>
              </div>
            </article>
          );
        })}
      </section>

      <div className="klar-card p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-sm text-ink">
          <Sparkles size={18} className="text-accent shrink-0" aria-hidden="true" />
          <span>{t('tipsScreen.coachPrompt')}</span>
        </div>
        <Link
          to="/ai-coach"
          className="px-4 py-2 rounded-xl bg-accent text-on-accent text-sm font-medium shrink-0 hover:bg-accent-strong transition-colors"
        >
          {t('tipsScreen.toCoach')}
        </Link>
      </div>
    </div>
  );
}
