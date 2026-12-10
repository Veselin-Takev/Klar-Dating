import { useTranslation } from 'react-i18next';
import { BackNavigation } from '../components/BackNavigation';
import { Meilensteine } from '../components/Meilensteine';

export default function MeilensteineAlle() {
  const { t } = useTranslation();

  return (
    <div className="klar-page max-w-2xl mx-auto p-4 sm:p-6 space-y-6 pb-24">
      <div className="flex items-center gap-3">
        <BackNavigation fallback="/" />
        <h1 className="text-2xl font-semibold text-ink">{t('milestonesScreen.allTitle')}</h1>
      </div>
      <Meilensteine showAll />
    </div>
  );
}
