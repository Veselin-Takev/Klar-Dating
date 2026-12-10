import { useTranslation } from 'react-i18next';
import { BackNavigation } from '../components/BackNavigation';
import { DiditVerification } from '../components/DiditVerification';

export default function Verifizierung() {
  const { t } = useTranslation();

  return (
    <div className="klar-page max-w-2xl mx-auto p-4 sm:p-6 space-y-6 pb-24">
      <div className="flex items-center gap-3">
        <BackNavigation fallback="/profile" />
        <h1 className="text-2xl font-semibold text-ink">{t('kyc.screenTitle')}</h1>
      </div>
      <p className="text-sm text-muted">{t('kyc.screenIntro')}</p>
      <DiditVerification />
    </div>
  );
}
