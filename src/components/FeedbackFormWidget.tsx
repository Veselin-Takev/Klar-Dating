import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquareHeart, Send, CheckCircle2 } from 'lucide-react';
import { useOnline } from '../lib/useOnline';
import { authFetch } from '../lib/authFetch';

export function FeedbackFormWidget() {
  const { t } = useTranslation();
  const online = useOnline();
  const [rating, setRating] = useState<number>(0);
  const [text, setText] = useState('');
  const [zustand, setZustand] = useState<'leer' | 'lade' | 'erfolg' | 'fehler'>('leer');
  const [errorMsg, setErrorMsg] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!online) {
    return (
      <div className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 text-center text-stone-500 dark:text-stone-400 text-sm">
        {t('profileScreen.feedback.offline')}
      </div>
    );
  }

  const submit = async () => {
    if (rating === 0 || zustand === 'lade') return;
    setZustand('lade');
    setErrorMsg('');
    try {
      const res = await authFetch('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ rating, text })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({})) as { error?: unknown };
        throw new Error(typeof errorData.error === 'string' ? errorData.error : t('profileScreen.feedback.submitFailed'));
      }
      if (mountedRef.current) setZustand('erfolg');
    } catch (e: unknown) {
      if (!mountedRef.current) return;
      setErrorMsg(e instanceof Error ? e.message : t('profileScreen.feedback.submitFailed'));
      setZustand('fehler');
    }
  };

  if (zustand === 'erfolg') {
    return (
      <div className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6 flex flex-col items-center justify-center text-center gap-2">
        <CheckCircle2 size={24} className="text-emerald-500" aria-hidden="true" />
        <p role="status" aria-live="polite" className="font-medium text-stone-900 dark:text-stone-100">{t('profileScreen.feedback.thanksTitle')}</p>
        <p className="text-sm text-stone-500 dark:text-stone-400">{t('profileScreen.feedback.thanksBody')}</p>
      </div>
    );
  }

  return (
    <div className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl p-5 mb-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-10 h-10 rounded-full bg-brand/10 dark:bg-brand-light/10 flex items-center justify-center shrink-0">
          <MessageSquareHeart size={20} className="text-brand dark:text-brand-light" aria-hidden="true" />
        </div>
        <div>
          <h3 className="font-medium text-stone-900 dark:text-stone-100">{t('profileScreen.feedback.prompt')}</h3>
          <p className="text-sm text-stone-500 dark:text-stone-400">{t('profileScreen.feedback.thanksBody')}</p>
        </div>
      </div>

      {zustand === 'fehler' && (
        <div role="alert" className="text-xs text-red-600 dark:text-red-300 mb-3 bg-red-50 dark:bg-red-950/40 p-2 rounded">{errorMsg}</div>
      )}

      <div className="flex gap-2 mb-4 justify-between max-w-[200px]">
        {[1,2,3,4,5].map(r => (
          <button
            key={r}
            type="button"
            aria-label={t('profileScreen.feedback.ratingLabel', { rating: r })}
            aria-pressed={rating === r}
            onClick={() => setRating(r)}
            disabled={zustand === 'lade'}
            className={`w-8 h-8 rounded-full text-sm font-medium transition-colors ${rating === r ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900' : 'bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-brand dark:hover:border-brand-light'}`}
          >
            {r}
          </button>
        ))}
      </div>

      <textarea
        value={text}
        onChange={e => setText(e.target.value)}
        disabled={zustand === 'lade'}
        maxLength={2000}
        placeholder={t('profileScreen.feedback.placeholder')}
        aria-label={t('profileScreen.feedback.suggestions')}
        className="w-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand/50 mb-3 resize-none h-24"
      />

      <button
        type="button"
        onClick={submit}
        disabled={rating === 0 || zustand === 'lade'}
        className="w-full bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 rounded-xl py-3 text-sm font-medium disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {zustand === 'lade' ? t('profileScreen.feedback.sending') : <><Send size={16} aria-hidden="true" /> {t('profileScreen.feedback.submit')}</>}
      </button>
    </div>
  );
}
