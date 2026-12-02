import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

interface BackNavigationProps {
  fallback: string;
  dirty?: boolean;
  disabled?: boolean;
  label?: string;
}

/** Safe in-app back navigation with an explicit fallback for direct/deep links. */
export function BackNavigation({ fallback, dirty = false, disabled = false, label }: BackNavigationProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const resolvedLabel = label ?? t('actions.back');

  const performNavigation = () => {
    setConfirmingDiscard(false);
    // The previous history entry may be external; never navigate outside Klar.
    const index = typeof window !== 'undefined' ? (window.history.state as { idx?: unknown } | null)?.idx : null;
    if (typeof index === 'number' && Number.isInteger(index) && index > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  };

  const goBack = () => {
    if (dirty && !confirmingDiscard) {
      setConfirmingDiscard(true);
      return;
    }
    performNavigation();
  };

  if (confirmingDiscard && dirty) {
    return (
      <div role="alert" className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-xs text-stone-900 dark:text-stone-100">
        <span>{t('actions.unsavedChanges')}</span>
        <button
          type="button"
          onClick={performNavigation}
          className="min-h-9 rounded-lg bg-stone-900 dark:bg-stone-100 px-2.5 py-1 font-semibold text-white dark:text-stone-900"
        >
          {t('actions.discard')}
        </button>
        <button
          type="button"
          onClick={() => setConfirmingDiscard(false)}
          className="min-h-9 rounded-lg border border-stone-300 dark:border-stone-600 px-2.5 py-1 font-medium text-stone-700 dark:text-stone-300"
        >
          {t('actions.stay')}
        </button>
      </div>
    );
  }

  return (
    <button type="button" onClick={goBack} disabled={disabled}
      className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-line-ui bg-[#FAF8F5] px-4 py-2 text-sm font-semibold text-stone-900 hover:bg-stone-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:opacity-50 dark:bg-stone-800 dark:text-stone-100 dark:hover:bg-stone-700">
      <ArrowLeft size={18} aria-hidden="true" />
      {resolvedLabel}
    </button>
  );
}
