import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Mail, Lock, ShieldCheck, ArrowRight, UserRound } from 'lucide-react';
import { useAuth } from '../lib/AuthContext';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { QuickThemeToggle } from '../components/QuickThemeToggle';

const AuthRecoveryModal = lazy(() =>
  import('../components/AuthRecoveryModal').then((m) => ({ default: m.AuthRecoveryModal })),
);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login() {
  const { t } = useTranslation();
  const { signInWithGoogle, signInAsGuest, signInWithEmail, signUpWithEmail } = useAuth();
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<'email' | 'password' | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const mountedRef = useRef(true);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const failField = (field: 'email' | 'password', message: string) => {
    setInvalidField(field);
    setError(message);
    (field === 'email' ? emailRef.current : passwordRef.current)?.focus();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setInvalidField(null);
    setInfo(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      failField('email', t('login.required'));
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      failField('email', t('login.invalidEmail'));
      return;
    }
    if (!password) {
      failField('password', t('login.required'));
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signUp') {
        await signUpWithEmail(trimmedEmail, password);
        if (mountedRef.current) setInfo(t('login.registered'));
      } else {
        await signInWithEmail(trimmedEmail, password);
      }
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/email-already-in-use') failField('email', t('login.emailUsed'));
      else if (code === 'auth/invalid-email') failField('email', t('login.invalidEmail'));
      else if (code === 'auth/weak-password') failField('password', t('login.weakPassword'));
      else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setError(t('login.invalid'));
      } else if (code === 'auth/operation-not-allowed') {
        setError(t('login.emailUnavailable'));
      } else if (code === 'auth/network-request-failed') {
        setError(t('login.networkError'));
      } else {
        setError(t('login.failed'));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleGoogle = async () => {
    if (busy) return;
    setError(null);
    setInvalidField(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/popup-closed-by-user') setError(t('login.cancelled'));
      else if (code === 'auth/popup-blocked') setError(t('login.popupBlocked'));
      else if (code === 'auth/network-request-failed') setError(t('login.networkError'));
      else if (code === 'auth/operation-not-allowed' || code === 'auth/unauthorized-domain') {
        setError(t('login.googleUnavailable'));
      } else {
        setError(t('login.failed'));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleGuest = async () => {
    if (busy) return;
    setError(null);
    setInvalidField(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInAsGuest();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        setError(t('login.guestUnavailable'));
      } else if (code === 'auth/network-request-failed') {
        setError(t('login.networkError'));
      } else {
        setError(t('login.guestFailed'));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <main className="klar-page min-h-[calc(100dvh-var(--contract-links-height,0px))] flex flex-col justify-between px-4 py-6 sm:px-6">
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="" className="w-8 h-8" />
          <span className="font-serif text-xl font-semibold tracking-tight text-ink">Klar</span>
        </div>
        <div className="flex items-center gap-2">
          <LanguageSwitcher />
          <QuickThemeToggle />
        </div>
      </header>

      <section className="w-full max-w-md mx-auto my-8 klar-card p-6 sm:p-8 space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-3xl font-semibold text-ink">{t('login.title')}</h1>
          <p className="text-sm text-muted">{t('login.subtitle')}</p>
        </div>

        {error && (
          <div id="login-error" role="alert" className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
            {error}
          </div>
        )}
        {info && (
          <div role="status" className="rounded-xl border border-accent/30 bg-accent-quiet px-4 py-3 text-sm text-ink">
            {info}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="block text-sm font-medium text-ink">
              {t('login.email')}
            </label>
            <div className="relative">
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" aria-hidden="true" />
              <input
                ref={emailRef}
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                disabled={busy}
                aria-invalid={invalidField === 'email'}
                aria-describedby={invalidField === 'email' && error ? 'login-error' : undefined}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (invalidField === 'email') setInvalidField(null);
                }}
                className={`w-full min-h-11 rounded-xl border bg-canvas pl-10 pr-3.5 py-2.5 text-ink ${invalidField === 'email' ? 'border-warn' : 'border-line-ui'}`}
                placeholder={t('legalFooter.emailPlaceholder')}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="login-password" className="block text-sm font-medium text-ink">
                {t('login.password')}
              </label>
              <button
                type="button"
                onClick={() => setRecoveryOpen(true)}
                className="text-xs font-medium text-accent underline hover:opacity-80 cursor-pointer"
              >
                {t('login.forgot')}
              </button>
            </div>
            <div className="relative">
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" aria-hidden="true" />
              <input
                ref={passwordRef}
                id="login-password"
                name="password"
                type="password"
                autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
                required
                disabled={busy}
                aria-invalid={invalidField === 'password'}
                aria-describedby={invalidField === 'password' && error ? 'login-error' : undefined}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (invalidField === 'password') setInvalidField(null);
                }}
                className={`w-full min-h-11 rounded-xl border bg-canvas pl-10 pr-3.5 py-2.5 text-ink ${invalidField === 'password' ? 'border-warn' : 'border-line-ui'}`}
                placeholder="••••••••"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-12 rounded-xl bg-accent text-on-accent font-medium flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
          >
            <span>{busy ? t('login.loading') : mode === 'signUp' ? t('login.signUp') : t('login.signIn')}</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>

        <div className="relative flex items-center justify-center">
          <span className="w-full border-t border-line" />
          <span className="bg-surface px-3 text-xs text-muted uppercase tracking-wider">{t('login.or')}</span>
          <span className="w-full border-t border-line" />
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            className="w-full min-h-11 rounded-xl border border-line-ui bg-canvas text-ink font-medium px-4 py-2.5 flex items-center justify-center gap-2 hover:bg-accent-quiet transition-colors disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{t('login.google')}</span>
          </button>

          <button
            type="button"
            onClick={handleGuest}
            disabled={busy}
            className="w-full min-h-11 rounded-xl border border-line-ui bg-surface text-ink font-medium px-4 py-2.5 flex items-center justify-center gap-2 hover:bg-accent-quiet transition-colors disabled:opacity-50 cursor-pointer"
          >
            <UserRound size={16} aria-hidden="true" />
            <span>{t('login.guest')}</span>
          </button>
        </div>

        <div className="text-center pt-1">
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'signIn' ? 'signUp' : 'signIn');
              setError(null);
              setInvalidField(null);
              setInfo(null);
            }}
            className="text-sm text-accent underline hover:opacity-80 cursor-pointer"
          >
            {mode === 'signUp' ? t('login.existing') : t('login.newAccount')}
          </button>
        </div>
      </section>

      <footer className="w-full max-w-5xl mx-auto text-center text-xs text-muted flex flex-wrap items-center justify-center gap-4">
        <Link to="/rechtstexte/datenschutz" className="underline hover:text-ink">
          {t('profileSafety.privacyPolicy')}
        </Link>
        <Link to="/rechtstexte/agb" className="underline hover:text-ink">
          {t('profileSafety.terms')}
        </Link>
        <Link to="/rechtstexte/impressum" className="underline hover:text-ink">
          {t('legalFooter.imprint')}
        </Link>
      </footer>

      {recoveryOpen && (
        <Suspense fallback={null}>
          <AuthRecoveryModal
            isOpen
            onClose={() => setRecoveryOpen(false)}
            defaultEmail={email}
          />
        </Suspense>
      )}
    </main>
  );
}
