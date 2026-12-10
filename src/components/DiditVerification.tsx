import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authFetch } from '../lib/authFetch';
import { normalizeLanguage } from '../i18n/locale';

function parseKycNotice(data: unknown): { status: string; privacyUrl: string; consentVersion: string } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (typeof record.status !== 'string' || !record.status) return null;
  let safePrivacyUrl = '';
  if (typeof record.privacyUrl === 'string' && record.privacyUrl.trim()) {
    const rawUrl = record.privacyUrl.trim();
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
      const parsed = new URL(rawUrl, origin);
      if (rawUrl.startsWith('/') && !rawUrl.startsWith('//') && parsed.origin === origin) {
        safePrivacyUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      } else if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        safePrivacyUrl = parsed.href;
      }
    } catch {
      safePrivacyUrl = '';
    }
  }
  const consentVersion = typeof record.consentVersion === 'string' ? record.consentVersion : '';
  return { status: record.status, privacyUrl: safePrivacyUrl, consentVersion };
}

/** Hosted flow: raw ID documents and camera frames never transit the app. */
export function DiditVerification() {
  const { t, i18n } = useTranslation(); const heading = useId(); const consentId = useId();
  const [consent, setConsent] = useState(false); const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('loading');
  const [notice, setNotice] = useState<{ privacyUrl: string; consentVersion: string } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    authFetch('/api/kyc/status', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const parsed = parseKycNotice(await response.json().catch(() => null));
      if (!parsed) throw new Error();
      if (!controller.signal.aborted && mountedRef.current) {
        setStatus(parsed.status);
        setNotice(parsed.privacyUrl ? { privacyUrl: parsed.privacyUrl, consentVersion: parsed.consentVersion } : null);
      }
    }).catch(() => { if (!controller.signal.aborted && mountedRef.current) setStatus('unavailable'); });
    return () => { mountedRef.current = false; controller.abort(); };
  }, []);
  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await authFetch('/api/kyc/status', { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error();
      const parsed = parseKycNotice(await response.json().catch(() => null));
      if (!parsed) throw new Error();
      if (mountedRef.current) {
        setStatus(parsed.status);
        setNotice(parsed.privacyUrl ? { privacyUrl: parsed.privacyUrl, consentVersion: parsed.consentVersion } : null);
        setConsent(false);
      }
    } catch { if (mountedRef.current) setStatus('unavailable'); } finally { if (mountedRef.current) setBusy(false); }
  }
  async function start() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await authFetch('/api/kyc/start', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ consent, consentVersion: notice?.consentVersion, language: normalizeLanguage(i18n.language) }), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error();
      const payload = (await response.json().catch(() => ({}))) as { url?: unknown };
      if (typeof payload.url !== 'string' || !payload.url) throw new Error();
      const url = new URL(payload.url);
      if (url.origin !== 'https://verify.didit.me' || url.username || url.password) throw new Error();
      window.location.assign(url.href);
    } catch { if (mountedRef.current) setStatus('unavailable'); } finally { if (mountedRef.current) setBusy(false); }
  }
  return <section aria-labelledby={heading} className="klar-card rounded-2xl p-5 mb-6 space-y-4">
    <h2 id={heading} className="text-lg font-medium text-ink">{t('kyc.title')}</h2>
    <p className="text-sm text-muted">{t('kyc.description')}</p>
    <p role="status" aria-live="polite" className="text-sm font-medium text-ink">{status === 'approved' ? t('kyc.approved') : status === 'loading' ? t('status.loading') : status === 'unavailable' ? t('kyc.unavailable') : t('kyc.pending')}</p>
    {status !== 'approved' && status !== 'unavailable' && notice && <>
      <label htmlFor={consentId} className="flex gap-3 items-start cursor-pointer text-sm text-ink">
        <input id={consentId} type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} className="mt-0.5 accent-accent" />
        <span>{t('kyc.consent')}</span>
      </label>
      <div>
        <a href={notice.privacyUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-accent underline hover:opacity-80">{t('kyc.privacy')}</a>
      </div>
    </>}
    <div className="flex flex-wrap items-center gap-3 pt-1">
      {status !== 'approved' && status !== 'unavailable' && notice && (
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
