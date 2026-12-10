import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { sendPasswordReset, sendMagicLink, type RecoveryResult } from '../services/authRecovery';
import { useModalAccessibility } from '../lib/useModalAccessibility';
interface Props { isOpen: boolean; onClose: () => void; defaultEmail?: string }
export function AuthRecoveryModal({ isOpen, onClose, defaultEmail = '' }: Props) {
  const { t } = useTranslation(); const title = useId(); const field = useId();
  const { dialogRef } = useModalAccessibility<HTMLDivElement>(onClose, isOpen);
  const [tab, setTab] = useState<'magic' | 'password'>('password'); const [email, setEmail] = useState(defaultEmail);
  const [loading, setLoading] = useState(false); const [feedback, setFeedback] = useState<RecoveryResult | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  if (!isOpen) return null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    if (!email.trim()) {
      setFeedback({ ok: false, code: 'emailRequired' });
      return;
    }
    setLoading(true); setFeedback(null);
    try {
      const result = await (tab === 'magic' ? sendMagicLink(email) : sendPasswordReset(email));
      if (mountedRef.current) setFeedback(result);
    } catch {
      if (mountedRef.current) setFeedback({ ok: false, code: 'sendFailed' });
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
    <button type="button" aria-label={t('recovery.close')} onClick={onClose} className="absolute inset-0 w-full h-full" />
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={title}
      className="relative z-10 w-full max-w-md rounded-2xl bg-surface border border-line-ui p-6 text-ink shadow-2xl max-h-full overflow-y-auto">
      <div className="flex justify-between gap-4 items-center mb-5">
        <h2 id={title} className="text-xl font-bold">{t('recovery.title')}</h2>
        <button type="button" onClick={onClose} className="min-h-11 min-w-11 rounded-lg hover:bg-canvas transition-colors cursor-pointer" aria-label={t('recovery.close')}>×</button>
      </div>
      <div role="group" aria-label={t('recovery.method')} className="flex gap-2 mb-4">
        <button
          type="button"
          aria-pressed={tab === 'magic'}
          disabled={loading}
          className={`min-h-11 px-3 rounded-lg text-sm transition-colors cursor-pointer ${
            tab === 'magic'
              ? 'bg-accent-quiet text-accent font-semibold border border-accent/30'
              : 'text-muted hover:text-ink border border-transparent'
          }`}
          onClick={() => { setTab('magic'); setFeedback(null); }}
        >
          {t('recovery.magic')}
        </button>
        <button
          type="button"
          aria-pressed={tab === 'password'}
          disabled={loading}
          className={`min-h-11 px-3 rounded-lg text-sm transition-colors cursor-pointer ${
            tab === 'password'
              ? 'bg-accent-quiet text-accent font-semibold border border-accent/30'
              : 'text-muted hover:text-ink border border-transparent'
          }`}
          onClick={() => { setTab('password'); setFeedback(null); }}
        >
          {t('recovery.password')}
        </button>
      </div>
      <p className="text-muted mb-4">{t(tab === 'magic' ? 'recovery.magicHint' : 'recovery.passwordHint')}</p>
      {feedback && <p role={feedback.ok ? 'status' : 'alert'} className="mb-4">{t(`recovery.${feedback.code}`)}</p>}
      <form onSubmit={submit} className="space-y-4">
        <label htmlFor={field} className="block">{t('login.email')}</label>
        <input id={field} name="email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className="w-full min-h-11 rounded-lg border border-line-ui p-2 bg-canvas" />
        <div className="flex justify-end gap-4">
          <button type="button" onClick={onClose} className="min-h-11 px-3 rounded-lg text-muted hover:text-ink transition-colors cursor-pointer">{t('actions.cancel')}</button>
          <button type="submit" disabled={loading} className="min-h-11 px-4 rounded-lg bg-accent text-on-accent font-medium cursor-pointer disabled:opacity-50">{t(loading ? 'recovery.sending' : tab === 'magic' ? 'recovery.requestMagic' : 'recovery.requestReset')}</button>
        </div>
      </form>
    </div>
  </div>;
}
