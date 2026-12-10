import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams, useSearchParams, Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CheckCircle2, Download, FileText } from 'lucide-react';

interface ContractReceipt {
  reference: string;
  receivedAt: string;
  action: 'kuendigen' | 'widerrufen';
  name: string;
  email: string;
  contract: string;
  cancellationType?: 'ordinary' | 'extraordinary';
  requestedEnd?: string;
  reason?: string;
}

export default function Vertraege() {
  const { action } = useParams<{ action?: string }>();
  const [searchParams] = useSearchParams();
  const { t, i18n } = useTranslation();

  const langParam = searchParams.get('lang');
  useEffect(() => {
    if (langParam && ['de', 'en', 'fr', 'es'].includes(langParam) && i18n.language !== langParam) {
      void i18n.changeLanguage(langParam);
    }
  }, [langParam, i18n]);

  const mode: 'kuendigen' | 'widerrufen' = action === 'widerrufen' ? 'widerrufen' : 'kuendigen';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [contract, setContract] = useState('');
  const [cancellationType, setCancellationType] = useState<'ordinary' | 'extraordinary'>('ordinary');
  const [requestedEnd, setRequestedEnd] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorState, setErrorState] = useState<{ mode: 'kuendigen' | 'widerrufen'; message: string } | null>(null);
  const [receipt, setReceipt] = useState<ContractReceipt | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeReceipt = receipt?.action === mode ? receipt : null;
  const error = errorState?.mode === mode ? errorState.message : null;
  const setError = (message: string | null) => {
    setErrorState(message ? { mode, message } : null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedContract = contract.trim();
    const trimmedReason = reason.trim();

    if (
      !trimmedName ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) ||
      !trimmedContract ||
      (mode === 'kuendigen' && cancellationType === 'extraordinary' && !trimmedReason)
    ) {
      setError(t('contracts.invalid'));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`/api/vertraege/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          contract: trimmedContract,
          cancellationType: mode === 'kuendigen' ? cancellationType : undefined,
          requestedEnd: mode === 'kuendigen' ? requestedEnd.trim() || undefined : undefined,
          reason: trimmedReason || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        reference?: string;
        receivedAt?: string;
        error?: string;
      };
      if (!mountedRef.current) return;
      if (!response.ok || !data.ok || !data.reference || !data.receivedAt) {
        setError(data.error || t('contracts.unavailable'));
        return;
      }
      setReceipt({
        reference: data.reference,
        receivedAt: data.receivedAt,
        action: mode,
        name: trimmedName,
        email: trimmedEmail,
        contract: trimmedContract,
        cancellationType: mode === 'kuendigen' ? cancellationType : undefined,
        requestedEnd: mode === 'kuendigen' ? requestedEnd.trim() || undefined : undefined,
        reason: trimmedReason || undefined,
      });
    } catch {
      if (mountedRef.current) {
        setError(t('contracts.unavailable'));
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const downloadReceipt = () => {
    if (!activeReceipt) return;
    const lines = [
      `Klar — ${t('contracts.receipt')}`,
      `${t('contracts.reference')}: ${activeReceipt.reference}`,
      `${t('contracts.receivedAt')}: ${activeReceipt.receivedAt}`,
      `${t('contracts.name')}: ${activeReceipt.name}`,
      `${t('contracts.email')}: ${activeReceipt.email}`,
      `${t('contracts.contract')}: ${activeReceipt.contract}`,
      activeReceipt.action === 'kuendigen'
        ? `${t('contracts.cancellationType')}: ${
            activeReceipt.cancellationType === 'extraordinary'
              ? t('contracts.extraordinary')
              : t('contracts.ordinary')
          }`
        : t('contracts.withdrawDeclaration'),
      activeReceipt.action === 'kuendigen'
        ? `${t('contracts.termination')}: ${activeReceipt.requestedEnd || t('contracts.earliest')}`
        : '',
      activeReceipt.reason ? `${t('contracts.reason')}: ${activeReceipt.reason}` : '',
      '',
      t('contracts.receiptNote'),
    ].filter(Boolean);

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `klar-${activeReceipt.action}-${activeReceipt.reference}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const title = mode === 'kuendigen' ? t('contracts.cancelLink') : t('contracts.withdrawLink');
  const declaration = mode === 'kuendigen' ? t('contracts.cancelDeclaration') : t('contracts.withdrawDeclaration');
  const submitLabel = mode === 'kuendigen' ? t('contracts.confirmCancel') : t('contracts.confirmWithdraw');

  return (
    <main className="min-h-[calc(100dvh-var(--contract-links-height,0px))] bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 px-4 py-8">
      <div className="max-w-2xl mx-auto">
        <div className="mb-6 flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Klar</span>
          </Link>
          <div className="flex items-center gap-3 text-xs">
            <Link
              to={`/vertraege/kuendigen?lang=${encodeURIComponent(i18n.language)}`}
              className={`underline-offset-4 hover:underline ${mode === 'kuendigen' ? 'font-semibold text-stone-900 dark:text-stone-100' : 'text-stone-500'}`}
            >
              {t('contracts.cancelLink')}
            </Link>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">|</span>
            <Link
              to={`/vertraege/widerrufen?lang=${encodeURIComponent(i18n.language)}`}
              className={`underline-offset-4 hover:underline ${mode === 'widerrufen' ? 'font-semibold text-stone-900 dark:text-stone-100' : 'text-stone-500'}`}
            >
              {t('contracts.withdrawLink')}
            </Link>
          </div>
        </div>

        <section className="rounded-3xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-6 sm:p-8 shadow-sm">
          <div className="flex items-start gap-3 mb-4">
            <div className="rounded-2xl bg-stone-100 dark:bg-stone-800 p-2.5 text-stone-700 dark:text-stone-200">
              <FileText size={20} aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-serif text-2xl sm:text-3xl text-stone-900 dark:text-stone-100">{title}</h1>
              <p className="mt-2 text-sm text-stone-600 dark:text-stone-400 leading-relaxed">{t('contracts.intro')}</p>
            </div>
          </div>

          {activeReceipt ? (
            <div role="status" aria-live="polite" className="mt-6 space-y-5">
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-5">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold">
                  <CheckCircle2 size={20} aria-hidden="true" />
                  <h2>{t('contracts.receipt')}</h2>
                </div>
                <dl className="mt-4 grid gap-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2 border-b border-emerald-200/70 dark:border-emerald-900/60 pb-2">
                    <dt className="text-stone-600 dark:text-stone-400">{t('contracts.reference')}</dt>
                    <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100">{activeReceipt.reference}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 border-b border-emerald-200/70 dark:border-emerald-900/60 pb-2">
                    <dt className="text-stone-600 dark:text-stone-400">{t('contracts.receivedAt')}</dt>
                    <dd className="font-mono text-stone-900 dark:text-stone-100">{activeReceipt.receivedAt}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 border-b border-emerald-200/70 dark:border-emerald-900/60 pb-2">
                    <dt className="text-stone-600 dark:text-stone-400">{t('contracts.contract')}</dt>
                    <dd className="text-stone-900 dark:text-stone-100">{activeReceipt.contract}</dd>
                  </div>
                  {activeReceipt.action === 'kuendigen' && (
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt className="text-stone-600 dark:text-stone-400">{t('contracts.termination')}</dt>
                      <dd className="text-stone-900 dark:text-stone-100">
                        {activeReceipt.requestedEnd || t('contracts.earliest')}
                      </dd>
                    </div>
                  )}
                </dl>
                <p className="mt-4 text-xs leading-relaxed text-stone-700 dark:text-stone-300">
                  {t('contracts.receiptNote')}
                </p>
              </div>

              <button
                type="button"
                onClick={downloadReceipt}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 px-6 py-3 text-sm font-medium hover:opacity-90 transition-opacity"
              >
                <Download size={16} aria-hidden="true" />
                {t('contracts.download')}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
              <div>
                <label htmlFor="contract-name" className="block text-sm font-medium mb-1">
                  {t('contracts.name')} *
                </label>
                <input
                  id="contract-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="contract-email" className="block text-sm font-medium mb-1">
                  {t('contracts.email')} *
                </label>
                <input
                  id="contract-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="contract-ref" className="block text-sm font-medium mb-1">
                  {t('contracts.contract')} *
                </label>
                <input
                  id="contract-ref"
                  type="text"
                  required
                  value={contract}
                  onChange={(e) => setContract(e.target.value)}
                  placeholder="Klar Plus"
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                />
              </div>

              {mode === 'kuendigen' && (
                <>
                  <div>
                    <label htmlFor="contract-type" className="block text-sm font-medium mb-1">
                      {t('contracts.cancellationType')}
                    </label>
                    <select
                      id="contract-type"
                      value={cancellationType}
                      onChange={(e) => setCancellationType(e.target.value as 'ordinary' | 'extraordinary')}
                      className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                    >
                      <option value="ordinary">{t('contracts.ordinary')}</option>
                      <option value="extraordinary">{t('contracts.extraordinary')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="contract-end" className="block text-sm font-medium mb-1">
                      {t('contracts.requestedEnd')}
                    </label>
                    <input
                      id="contract-end"
                      type="date"
                      value={requestedEnd}
                      onChange={(e) => setRequestedEnd(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="contract-reason" className="block text-sm font-medium mb-1">
                  {t('contracts.reason')}
                </label>
                <textarea
                  id="contract-reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 px-4 py-3 text-sm"
                />
              </div>

              <p className="rounded-xl bg-stone-50 dark:bg-stone-800/70 border border-stone-200 dark:border-stone-700 p-3.5 text-sm text-stone-700 dark:text-stone-300">
                {declaration}
              </p>

              {error && (
                <div role="alert" className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3.5 text-sm text-red-700 dark:text-red-300">
                  <p className="font-semibold">{t('contracts.error')}</p>
                  <p className="mt-1">{error}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-full bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 px-6 py-3.5 text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {submitLabel}
              </button>
              <p className="text-xs text-stone-500 dark:text-stone-400">{t('contracts.back')}</p>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
