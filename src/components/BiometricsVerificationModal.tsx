import { useId, useState, useRef, useEffect } from 'react';
import { authFetch } from '../lib/authFetch';
import { useModalAccessibility } from '../lib/useModalAccessibility';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

type Props = { isOpen: boolean; onSuccess: () => void; onCancel: () => void };
/** A status dialog must never simulate a successful identity check. */
export function BiometricsVerificationModal({ isOpen, onSuccess, onCancel }: Props) {
  const title = useId();
  const { t } = useTranslation();
  const { dialogRef } = useModalAccessibility<HTMLDivElement>(onCancel, isOpen);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!isOpen) return null;
  const check = async () => {
    setBusy(true); setMessage('');
    try {
      const response = await authFetch('/api/kyc/status');
      if (!response.ok) throw new Error('status unavailable');
      const text = await response.text();
      const result: unknown = text ? JSON.parse(text) : null;
      if (!mountedRef.current) return;
      if (typeof result !== 'object' || result === null || !('status' in result) || typeof result.status !== 'string') {
        throw new Error('status unavailable');
      }
      switch (result.status) {
        case 'approved':
          onSuccess();
          return;
        case 'pending':
        case 'review':
        case 'not_started':
        case 'unverified':
          setMessage(t('kyc.photoPending'));
          return;
        case 'unavailable':
        default:
          throw new Error('status unavailable');
      }
    } catch {
      if (mountedRef.current) setMessage(t('kyc.statusUnavailable'));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={title} className="bg-surface text-ink max-w-md rounded-2xl p-6">
      <h2 id={title} className="text-xl font-bold">{t('kyc.photoTitle')}</h2>
      <p className="my-4">{t('kyc.photoDescription')}</p>
      <Link to="/verifizierung" onClick={onCancel} className="underline">{t('kyc.photoOpen')}</Link>
      <p role="status" aria-live="polite">{message}</p>
      <div className="flex gap-4 mt-4">
        <button type="button" onClick={onCancel}>{t('actions.close')}</button>
        <button type="button" disabled={busy} onClick={check}>{busy ? t('kyc.statusChecking') : t('kyc.refresh')}</button>
      </div>
    </div>
  </div>;
}
