import { useState, useEffect, useCallback, useRef } from 'react';
import { AlertOctagon, WifiOff } from 'lucide-react';
import { useModalAccessibility } from '../lib/useModalAccessibility';

export function GlobalErrorOverlay() {
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [retrying, setRetrying] = useState(false);
  const failuresRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const visible = hasError || isOffline;
  const { dialogRef } = useModalAccessibility<HTMLDivElement>(undefined, visible);

  const checkConnection = useCallback(async (manual = false) => {
    if (!navigator.onLine || !mountedRef.current) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    if (manual) setRetrying(true);
    try {
      const antwort = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
      if (!antwort.ok) throw new Error(`HTTP ${antwort.status}`);
      if (!mountedRef.current) return;
      failuresRef.current = 0;
      setHasError(false);
      setErrorMessage('');
    } catch (err) {
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      failuresRef.current += 1;
      if (manual || failuresRef.current >= 2) {
        setHasError(true);
        setErrorMessage('Verbindung zum Server fehlgeschlagen. Bitte versuche es später erneut.');
      }
    } finally {
      if (manual && mountedRef.current) setRetrying(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const handleOnline = () => {
      setIsOffline(false);
      void checkConnection(false);
    };
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const interval = setInterval(() => {
      void checkConnection(false);
    }, 30000);
    const initialCheck = !isOffline ? setTimeout(() => { void checkConnection(false); }, 0) : null;

    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
      if (initialCheck !== null) clearTimeout(initialCheck);
    };
  }, [isOffline, checkConnection]);

  if (!visible) return null;

  const title = isOffline ? 'Keine Internetverbindung' : 'Verbindung unterbrochen';
  const description = isOffline
    ? 'Bitte überprüfe deine Netzwerkverbindung, um Klar weiter zu nutzen.'
    : errorMessage || 'Ein unerwarteter Fehler ist aufgetreten. Bitte versuche es erneut.';

  return (
    <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="global-error-title"
        aria-describedby="global-error-description"
        tabIndex={-1}
        className="bg-surface border border-line rounded-3xl p-6 w-full max-w-sm text-center shadow-sm"
      >
        <div aria-hidden="true" className="w-16 h-16 bg-warn/10 rounded-full flex items-center justify-center mx-auto mb-4">
          {isOffline ? (
            <WifiOff size={32} className="text-warn" />
          ) : (
            <AlertOctagon size={32} className="text-warn" />
          )}
        </div>
        <h2 id="global-error-title" className="text-xl font-bold text-ink mb-2">
          {title}
        </h2>
        <p id="global-error-description" className="text-muted mb-6 text-sm">
          {description}
        </p>
        <div className="space-y-2.5">
          {!isOffline && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => { void checkConnection(true); }}
              className="w-full min-h-11 py-3 bg-accent text-on-accent rounded-xl font-medium transition-opacity hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {retrying ? 'Prüfe Verbindung…' : 'Erneut prüfen'}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-11 py-3 border border-line-ui bg-canvas text-ink rounded-xl font-medium transition-colors hover:bg-accent-quiet cursor-pointer"
          >
            Neu laden
          </button>
        </div>
      </div>
    </div>
  );
}
