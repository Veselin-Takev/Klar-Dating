import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authFetch } from '../lib/authFetch';
import { normalizeLanguage } from '../i18n/locale';

/** Hosted flow: raw ID documents and camera frames never transit the app. */
export function DiditVerification() {
  const { t, i18n } = useTranslation(); const heading = useId(); const consentId = useId();
  const [consent, setConsent] = useState(false); const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('loading');
  const [notice, setNotice] = useState<{ privacyUrl: string; consentVersion: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    authFetch('/api/kyc/status', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json(); if (!controller.signal.aborted) { setStatus(result.status); setNotice(result); }
    }).catch(() => { if (!controller.signal.aborted) setStatus('unavailable'); });
    return () => controller.abort();
  }, []);
  async function refresh() {
    setBusy(true);
    try {
      const response = await authFetch('/api/kyc/status', { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(); const result = await response.json(); setStatus(result.status); setNotice(result); setConsent(false);
    } catch { setStatus('unavailable'); } finally { setBusy(false); }
  }
  async function start() {
    setBusy(true);
    try {
      const response = await authFetch('/api/kyc/start', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ consent, consentVersion: notice?.consentVersion, language: normalizeLanguage(i18n.language) }), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error();
      const payload = (await response.json()) as { url?: unknown };
      if (typeof payload.url !== 'string' || !payload.url) throw new Error();
      const url = new URL(payload.url);
      if (url.origin !== 'https://verify.didit.me' || url.username || url.password) throw new Error();
      window.location.assign(url.href);
    } catch { setStatus('unavailable'); } finally { setBusy(false); }
  }
  return <section aria-labelledby={heading} className="klar-card rounded-2xl p-5 mb-6 space-y-4">
    <h2 id={heading} className="text-lg font-medium text-ink">{t('kyc.title')}</h2>
    <p className="text-sm text-muted">{t('kyc.description')}</p>
    <p role="status" aria-live="polite" className="text-sm font-medium text-ink">{status === 'approved' ? t('kyc.approved') : status === 'loading' ? t('status.loading') : status === 'unavailable' ? t('kyc.unavailable') : t('kyc.pending')}</p>
    {status !== 'approved' && notice && <>
      <label htmlFor={consentId} className="flex gap-3 items-start cursor-pointer text-sm text-ink">
        <input id={consentId} type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} className="mt-0.5 accent-accent" />
        <span>{t('kyc.consent')}</span>
      </label>
      <div>
        <a href={notice.privacyUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-accent underline hover:opacity-80">{t('kyc.privacy')}</a>
      </div>
    </>}
    <div className="flex flex-wrap items-center gap-3 pt-1">
      {status !== 'approved' && notice && (
        <button
          type="button"
          className="min-h-11 px-5 py-2.5 rounded-xl bg-accent text-on-accent text-sm font-medium transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          disabled={busy || !consent}
          onClick={start}
        >
          {t('kyc.start')}
        </button>
      )}
      <button
        type="button"
        className="min-h-11 px-4 py-2.5 rounded-xl border border-line-ui text-sm font-medium text-ink hover:bg-canvas transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        disabled={busy}
        onClick={refresh}
      >
        {t('kyc.refresh')}
      </button>
    </div>
  </section>;
}
