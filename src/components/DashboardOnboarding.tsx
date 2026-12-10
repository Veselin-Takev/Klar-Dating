import { klarStorage } from '../lib/userScopedStorage';
import { useState, useEffect, useId, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'motion/react';
import { fetchWithTimeout } from '../lib/api';
import { useAuth } from '../lib/AuthContext';
import {
  DASHBOARD_ONBOARDING_VERSION,
  parseDashboardOnboardingState,
  type DashboardOnboardingState,
} from '../lib/storageParsers';
import { useModalAccessibility } from '../lib/useModalAccessibility';

const ONBOARDING_KEY = 'klar_onboarding_state';
const LEGACY_ONBOARDING_KEY = 'klar_onboarding_seen';
const ACTIVATION_STARTED_ID = 'onboarding_v2_started';
const ACTIVATION_COMPLETED_ID = 'onboarding_v2_completed';

function writeState(state: DashboardOnboardingState) {
  try {
    klarStorage.setItem(ONBOARDING_KEY, JSON.stringify(state));
    if (state.state !== 'in_progress') {
      klarStorage.setItem(LEGACY_ONBOARDING_KEY, 'true');
    }
  } catch {
    /* ignore storage errors */
  }
}

export function DashboardOnboarding() {
  const { t } = useTranslation();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const activeUid = user?.uid ?? null;
  const isDashboardRoute = location.pathname === '/';
  const [stepState, setStepState] = useState<{ uid: string; index: number } | null>(null);
  const [dismissedUid, setDismissedUid] = useState<string | null>(null);
  const startedTrackedUidRef = useRef<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const reducedMotion = useReducedMotion();

  const { state: persistedState, needsLegacyMigration } = useMemo(() => {
    if (authLoading || !activeUid) {
      return { state: null, needsLegacyMigration: false };
    }
    try {
      return parseDashboardOnboardingState(
        klarStorage.getItem(ONBOARDING_KEY),
        klarStorage.getItem(LEGACY_ONBOARDING_KEY),
      );
    } catch {
      return { state: null, needsLegacyMigration: false };
    }
  }, [activeUid, authLoading]);

  useEffect(() => {
    if (authLoading || !activeUid || !needsLegacyMigration || !persistedState) return;
    writeState(persistedState);
  }, [activeUid, authLoading, needsLegacyMigration, persistedState]);

  const isPersistedDismissed = Boolean(persistedState && persistedState.state !== 'in_progress');
  const isVisible = isDashboardRoute && !authLoading && Boolean(activeUid) && !isPersistedDismissed && dismissedUid !== activeUid;
  const step = activeUid && stepState && stepState.uid === activeUid ? stepState.index : 0;

  useEffect(() => {
    if (!isVisible || !activeUid || startedTrackedUidRef.current === activeUid) return;
    startedTrackedUidRef.current = activeUid;
    void fetchWithTimeout('/api/activation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventName: 'onboarding_started', eventId: ACTIVATION_STARTED_ID, metadata: { variant: 'v2' } }), timeout: 10000, retries: 0 }).catch(() => {});
    writeState({ version: DASHBOARD_ONBOARDING_VERSION, state: 'in_progress' });
  }, [activeUid, isVisible]);

  const close = (completed = false) => {
    if (!activeUid) return;
    setDismissedUid(activeUid);
    writeState(
      completed
        ? { version: DASHBOARD_ONBOARDING_VERSION, state: 'completed', completedAt: new Date().toISOString(), skipped: false }
        : { version: DASHBOARD_ONBOARDING_VERSION, state: 'skipped', skipped: true },
    );
    if (completed) {
      void fetchWithTimeout('/api/activation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventName: 'onboarding_completed', eventId: ACTIVATION_COMPLETED_ID, metadata: { variant: 'v2' } }), timeout: 10000, retries: 0 }).catch(() => {});
      void fetchWithTimeout('/api/launch/founding-claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 10000, retries: 0 }).catch(() => {});
    }
  };
  const { dialogRef, onKeyDown } = useModalAccessibility<HTMLDivElement>(() => close(), isVisible);
  if (!isVisible || !isDashboardRoute) return null;
  const rawSteps: unknown = t('dashboardOnboarding.steps', { returnObjects: true });
  const translatedSteps = Array.isArray(rawSteps)
    ? rawSteps.filter((entry): entry is { title: string; content: string } => (
        Boolean(entry)
        && typeof entry === 'object'
        && typeof (entry as Record<string, unknown>).title === 'string'
        && typeof (entry as Record<string, unknown>).content === 'string'
      ))
    : [];
  if (translatedSteps.length === 0) return null;
  const translate = t as unknown as (key: string) => string;
  const currentStep = translatedSteps[step] ?? translatedSteps[0];
  if (!currentStep) return null;


  return (
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-black/60">
      <motion.div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.15 }}
        className="bg-white dark:bg-stone-800 rounded-[24px] p-6 max-w-sm w-full max-h-[90dvh] overflow-y-auto"
      >
        <h2 id={titleId} className="text-xl font-serif text-stone-900 dark:text-white mb-2">{translate(currentStep.title)}</h2>
        <p id={descriptionId} className="text-base text-stone-600 dark:text-stone-300 mb-4">{translate(currentStep.content)}</p>
        <p role="status" className="text-sm text-stone-600 dark:text-stone-300 mb-6">
          {t('dashboardOnboarding.progress', { step: step + 1, total: translatedSteps.length })}<span className="sr-only">: {translate(currentStep.title)}</span>
        </p>
        <div className="flex flex-wrap justify-between items-center gap-3">
          <button type="button" onClick={() => close()} className="px-3 py-2.5 text-stone-700 dark:text-stone-200 rounded-full">{translate('dashboardOnboarding.skip')}</button>
          {step < translatedSteps.length - 1 ? (
            <button type="button" onClick={() => activeUid && setStepState({ uid: activeUid, index: step + 1 })} className="px-6 py-2.5 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 rounded-full font-medium">{translate('dashboardOnboarding.next')}</button>
          ) : (
            <button type="button" onClick={() => close(true)} className="px-6 py-2.5 bg-brand text-white rounded-full font-medium">{translate('dashboardOnboarding.start')}</button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
