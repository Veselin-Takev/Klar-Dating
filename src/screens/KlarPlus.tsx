// ═══════════════════════════════════════════════════════════════════════════
// Klar+ — eine eigene Seite statt 600 px mitten in den Einstellungen
//
// ── WOZU ──────────────────────────────────────────────────────────────────
// Bis zum 14.08.2026 stand die Vergleichstabelle als acht Zeilen mal drei
// Spalten im Reiter „Einstellungen" der Profilseite — zwischen der
// Fokuszeit und der Erscheinungsbild-Wahl. Zwei Dinge stimmten daran nicht:
//
//   · Wer die Helligkeit umstellen will, scrollt an einem Verkaufsangebot
//     vorbei. Das ist die Bauform, die man von den Apps kennt, gegen die
//     Klar antritt.
//   · Der Knopf „Klar+ entdecken" hatte kein `onClick`. Er sah aus wie ein
//     Weg und war keiner. `/api/subscribe-klar-plus` antwortet mit HTTP 501,
//     weil die Zahlungsabwicklung fehlt (server.ts) — der Knopf hätte also
//     ohnehin nirgendwo hingeführt.
//
// Siehe klar/27-profilseite-layout, Abschnitte 9b und 9c.
//
// ── WAS HIER ANDERS IST ───────────────────────────────────────────────────
// · Die Inhalte stehen in `src/lib/klarPlus.ts` und werden dort geprüft.
//   Diese Datei rendert nur, was dort steht — sie erfindet keine Zeile.
// · Kein Kaufknopf, solange `BUCHBAR === false`. Stattdessen ein Satz, der
//   den Stand nennt. Ein Kaufknopf vor einer 501 ist eine Sackgasse mit
//   Beschriftung.
// · Die Tabelle hat `<th scope>` in beiden Richtungen. Ohne `scope` liest
//   eine Vorlesehilfe eine Zelle als „Häkchen" vor, ohne zu sagen, wozu.
// ═══════════════════════════════════════════════════════════════════════════
import { Check, Minus } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { useAuth } from "../lib/AuthContext";
import { authFetch } from "../lib/authFetch";
import { BackNavigation } from "../components/BackNavigation";
import {
  LEISTUNGEN,
  ACHSEN,
  ACHSEN_REIHENFOLGE,
  HINWEIS_NICHT_BUCHBAR,
  BUCHBAR,
  type Wert,
} from "../lib/klarPlus";

/** Eine Zelle. Symbole bekommen einen vorlesbaren Text daneben, nicht statt. */
function Feld({ wert, spalte }: { wert: Wert; spalte: string }) {
  if (wert.art === "ja") {
    return (
      <>
        <Check size={16} className="mx-auto text-accent" aria-hidden="true" />
        <span className="sr-only">in {spalte} enthalten</span>
      </>
    );
  }
  if (wert.art === "nein") {
    return (
      <>
        <Minus size={16} className="mx-auto text-muted" aria-hidden="true" />
        <span className="sr-only">in {spalte} nicht enthalten</span>
      </>
    );
  }
  return <span>{wert.text}</span>;
}

function readCheckoutReturnParams(): { status: string | null; error: string | null; shouldCleanUrl: boolean } {
  if (typeof window === "undefined") {
    return { status: null, error: null, shouldCleanUrl: false };
  }
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('session_id')) {
    return { status: 'Willkommen bei Klar+! Dein Abonnement ist nun aktiv.', error: null, shouldCleanUrl: true };
  }
  if (urlParams.get('cancel')) {
    return { status: null, error: 'Der Bezahlvorgang wurde abgebrochen.', shouldCleanUrl: true };
  }
  return { status: null, error: null, shouldCleanUrl: false };
}

export default function KlarPlus() {
  const { user } = useAuth();
  const [initialReturn] = useState(readCheckoutReturnParams);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialReturn.error);
  const [statusMessage] = useState<string | null>(initialReturn.status);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (initialReturn.shouldCleanUrl) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    return () => {
      mountedRef.current = false;
    };
  }, [initialReturn.shouldCleanUrl]);

  const handleConversionClick = async () => {
    if (loading || !user?.uid) return;

    setLoading(true);
    setError(null);

    try {
      const res = await authFetch("/api/subscribe-klar-plus", {
        method: "POST",
        body: JSON.stringify({
          userId: user.uid,
          returnUrl: window.location.origin + "/klar-plus"
        })
      });

      const text = await res.text();
      let data: Record<string, unknown> = {};
      if (text) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === "object") data = parsed as Record<string, unknown>;
        } catch {
          data = {};
        }
      }
      if (!mountedRef.current) return;
      if (res.ok && typeof data.url === "string" && data.url) {
        let targetUrl: URL | null = null;
        try {
          targetUrl = new URL(data.url, window.location.origin);
        } catch {
          targetUrl = null;
        }
        if (targetUrl && (targetUrl.protocol === "https:" || targetUrl.origin === window.location.origin)) {
          window.location.href = targetUrl.href;
        } else {
          setError("Ungültige Weiterleitungsadresse vom Server.");
        }
      } else {
        setError(typeof data.error === "string" ? data.error : "Ein Fehler ist aufgetreten.");
      }
    } catch {
      if (mountedRef.current) setError("Verbindung zum Server fehlgeschlagen.");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };
  return (
    <div className="min-h-[100dvh] bg-canvas px-6 py-8 mx-auto w-full max-w-2xl">
      <BackNavigation fallback="/profile" disabled={loading} />

      <h1 className="text-3xl font-serif text-ink mb-3">Klar+</h1>

      <p className="text-muted mb-6 leading-relaxed">
        Acht Kontakte am Tag gelten für alle — auch mit Klar+. Das Kontingent
        ist bei Klar kein Mangel, den man wegkaufen kann, sondern der Grund,
        warum die App anders funktioniert. Klar+ macht diese acht besser,
        nicht mehr.
      </p>

      <div className="overflow-x-auto rounded-2xl border border-line-ui">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            Vergleich: Klar ohne Abo und Klar+ — {LEISTUNGEN.length} Zeilen
          </caption>
          <thead>
            <tr className="border-b border-line-ui">
              <th scope="col" className="p-3 font-medium text-muted">
                Funktion
              </th>
              <th scope="col" className="p-3 font-semibold text-ink text-center w-24">
                Klar
              </th>
              <th scope="col" className="p-3 font-semibold text-accent text-center w-24 bg-accent-quiet">
                Klar+
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {LEISTUNGEN.map((l) => (
              <tr key={l.id}>
                <th scope="row" className="p-3 font-normal text-ink align-top">
                  {l.name}
                  {l.erklaerung && (
                    <span className="block text-xs text-muted mt-0.5">{l.erklaerung}</span>
                  )}
                </th>
                <td className="p-3 text-center text-ink align-top">
                  <Feld wert={l.frei} spalte="Klar" />
                </td>
                <td className="p-3 text-center text-ink align-top bg-accent-quiet">
                  <Feld wert={l.plus} spalte="Klar+" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Wonach sich der Preis rechtfertigt — offen hingeschrieben, statt es
          dem Betrachter zu überlassen, es aus sechs Zeilen zu erschliessen. */}
      <h2 className="text-xl font-serif text-ink mt-10 mb-3">Wofür das Geld ist</h2>
      <ul className="space-y-2 mb-10">
        {ACHSEN_REIHENFOLGE.map((nr) => {
          const dazu = LEISTUNGEN.filter((l) => l.achse === nr);
          if (dazu.length === 0) return null;
          return (
            <li key={nr} className="text-ink">
              <span className="font-medium">{ACHSEN[nr]}</span>
              <span className="text-muted"> — {dazu.map((l) => l.name).join(", ")}</span>
            </li>
          );
        })}
      </ul>

      {statusMessage && (
        <p role="status" className="rounded-xl border border-accent/30 bg-accent-quiet text-ink px-4 py-3 mb-4 text-sm">
          {statusMessage}
        </p>
      )}
      {error && <p role="alert" className="text-red-500 mb-4 text-sm">{error}</p>}
      {BUCHBAR && (
        <button
          type="button"
          onClick={handleConversionClick}
          disabled={loading}
          className="w-full bg-accent hover:bg-accent-strong text-on-accent font-medium py-3 rounded-xl mb-6 transition-colors shadow-sm disabled:opacity-50"
        >
          {loading ? 'Wird geladen...' : 'Klar+ jetzt entdecken'}
        </button>
      )}
      {!BUCHBAR && (
        <div role="note" className="rounded-2xl border border-line-ui p-5">
          <p className="text-ink font-medium mb-1">Noch nicht buchbar</p>
          <p className="text-muted leading-relaxed">
            {HINWEIS_NICHT_BUCHBAR} Es gibt hier absichtlich keinen Kaufknopf:
            Die Zahlungsabwicklung ist nicht angebunden, und ein Knopf, der auf
            eine Fehlermeldung führt, wäre eine Sackgasse mit Beschriftung.
          </p>
        </div>
      )}
    </div>
  );
}
