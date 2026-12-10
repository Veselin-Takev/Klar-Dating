import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../lib/AuthContext";
import { getAuthToken } from "../lib/api";
import { getGuestConsentStorage, saveGuestConsent } from "../lib/guestConsent";
import {
  validateBirthdateFields,
  type BirthdateErrorCode,
  type BirthdateField,
} from "../lib/birthdateValidation";
import { LanguageSwitcher } from "./LanguageSwitcher";

// ═══════════════════════════════════════════════════════════════════════════
// DSG-02 — Altersangabe und Einwilligung
//
// Ein Dialog, zwei getrennte Schritte. Sie sind bewusst nicht zusammengelegt:
// Die Altersangabe ist Pflicht (ohne sie kein Konto), die Einwilligung ist
// freiwillig. Wer beides in einem Knopf bündelt, macht die Einwilligung
// unfreiwillig — und damit nach Art. 7 Abs. 2 DSGVO unwirksam.
//
// Was hier NICHT passiert:
//   · Kein „Alle akzeptieren" als hervorgehobener Knopf. Ablehnen muss
//     genauso leicht sein wie Zustimmen.
//   · Keine Vorauswahl der freiwilligen Zwecke. Ein vorangekreuztes Kästchen
//     ist keine Einwilligung (EuGH, Planet49).
//   · Kein Wegklicken ohne Entscheidung bei der Altersangabe.
// ═══════════════════════════════════════════════════════════════════════════

type Zwecke = { ki_auswertung: boolean; fehlerberichte: boolean; produktanalyse: boolean };
type AgeGateErrorKey =
  | "ageGate.errorMissing"
  | "ageGate.errorDayInvalid"
  | "ageGate.errorMonthInvalid"
  | "ageGate.errorYearInvalid"
  | "ageGate.errorAgeImplausible"
  | "ageGate.errorCalendarDate"
  | "ageGate.errorInvalid"
  | "ageGate.errorFutureOrInvalid"
  | "ageGate.errorUnderage"
  | "ageGate.errorAccountLocked"
  | "ageGate.errorRateLimit"
  | "ageGate.errorService"
  | "ageGate.errorOffline"
  | "ageGate.errorGeneric";
type FehlerState = { key: AgeGateErrorKey } | { raw: string } | null;

interface Props {
  /** Wird aufgerufen, sobald Alter geprüft und Einwilligung gespeichert ist. */
  onFertig?: () => void;
  /** Bereits volljährig bestätigt? Dann entfällt der erste Schritt. */
  alterBereitsGeprueft?: boolean;
}

export function EinwilligungUndAlter({ onFertig, alterBereitsGeprueft = false }: Props) {
  const { t } = useTranslation();
  const { refreshProfile, user } = useAuth();
  const [confirmedForUid, setConfirmedForUid] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [monat, setMonat] = useState("");
  const [jahr, setJahr] = useState("");
  const [invalidFields, setInvalidFields] = useState<BirthdateField[]>([]);
  const [zwecke, setZwecke] = useState<Zwecke>({ ki_auswertung: false, fehlerberichte: false, produktanalyse: false });
  const [fehlerState, setFehlerState] = useState<FehlerState>(null);
  const [laeuft, setLaeuft] = useState(false);
  const mountedRef = useRef(true);
  const tagRef = useRef<HTMLInputElement>(null);
  const monatRef = useRef<HTMLInputElement>(null);
  const jahrRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const currentUidKey = user?.uid ?? "";
  const schritt: "alter" | "einwilligung" =
    alterBereitsGeprueft || confirmedForUid === currentUidKey ? "einwilligung" : "alter";

  const fehler: string | null = fehlerState
    ? "key" in fehlerState
      ? t(fehlerState.key)
      : fehlerState.raw
    : null;

  function setFehlerKey(key: AgeGateErrorKey) {
    setFehlerState({ key });
  }

  function setFehlerRaw(raw: string) {
    setFehlerState({ raw });
  }

  function focusBirthdateField(field: BirthdateField) {
    if (field === "day") tagRef.current?.focus();
    else if (field === "month") monatRef.current?.focus();
    else jahrRef.current?.focus();
  }

  function errorKeyForValidationCode(code: BirthdateErrorCode): AgeGateErrorKey {
    switch (code) {
      case "MISSING_ALL":
        return "ageGate.errorMissing";
      case "INVALID_DAY":
        return "ageGate.errorDayInvalid";
      case "INVALID_MONTH":
        return "ageGate.errorMonthInvalid";
      case "INVALID_YEAR":
        return "ageGate.errorYearInvalid";
      case "IMPLAUSIBLE_AGE":
        return "ageGate.errorAgeImplausible";
      case "INVALID_CALENDAR_DATE":
        return "ageGate.errorCalendarDate";
      case "FUTURE_DATE":
        return "ageGate.errorFutureOrInvalid";
      case "UNDERAGE":
        return "ageGate.errorUnderage";
    }
  }

  function clearFieldError(field: BirthdateField) {
    setFehlerState(null);
    setInvalidFields((prev) => (prev.length === 0 ? prev : prev.filter((f) => f !== field)));
  }

  async function alterSenden(e: React.FormEvent) {
    e.preventDefault();
    if (laeuft) return;
    setFehlerState(null);

    const validation = validateBirthdateFields({ day: tag, month: monat, year: jahr });
    if (!validation.ok) {
      setInvalidFields(validation.invalidFields);
      setFehlerKey(errorKeyForValidationCode(validation.code));
      focusBirthdateField(validation.firstInvalidField);
      return;
    }

    setInvalidFields([]);
    const geburtsdatum = validation.isoDate;

    setLaeuft(true);
    try {
      const token = await getAuthToken();
      const res = await fetch("/api/account/alter", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ geburtsdatum }),
      });
      const rawData: unknown = await res.json().catch(() => ({}));
      if (!mountedRef.current) return;
      const daten = rawData && typeof rawData === 'object' && !Array.isArray(rawData)
        ? rawData as Record<string, unknown>
        : {};

      if (!res.ok) {
        switch (daten?.code) {
          case 'UNDERAGE_RESTRICTION':
            setInvalidFields(["day", "month", "year"]);
            setFehlerKey("ageGate.errorUnderage");
            focusBirthdateField("day");
            return;
          case 'UNDERAGE_ACCOUNT_LOCKED':
            setInvalidFields(["day", "month", "year"]);
            setFehlerKey("ageGate.errorAccountLocked");
            focusBirthdateField("day");
            return;
          case 'INVALID_DATE_FORMAT':
          case 'INVALID_BIRTHDATE':
          case 'INVALID_BIRTHDATE_FUTURE':
          case 'INVALID_BIRTHDATE_PLAUSIBILITY':
            setInvalidFields(["day", "month", "year"]);
            setFehlerKey("ageGate.errorInvalid");
            focusBirthdateField("day");
            return;
          default:
            if (res.status === 429) {
              setFehlerKey("ageGate.errorRateLimit");
              return;
            }
            if (res.status >= 500) {
              setFehlerKey("ageGate.errorService");
              return;
            }
            if (typeof daten.error === 'string') setFehlerRaw(daten.error);
            else setFehlerKey("ageGate.errorGeneric");
            return;
        }
      }

      if (daten?.ok !== true || daten?.isAdult !== true) {
        setFehlerKey("ageGate.errorGeneric");
        return;
      }

      const profile = await refreshProfile();
      if (!mountedRef.current) return;
      // Confirm the same UID's authoritative date and adult status from
      // Firestore before advancing. A 200 API response alone is insufficient.
      if (!profile || profile.isAdult !== true || profile.geburtsdatum !== geburtsdatum) {
        setFehlerKey("ageGate.errorGeneric");
        return;
      }
      setConfirmedForUid(currentUidKey);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const message = err instanceof Error ? err.message.toLowerCase() : '';
      if (err instanceof TypeError || message.includes('failed to fetch') || message.includes('network')) {
        setFehlerKey("ageGate.errorOffline");
      } else {
        setFehlerKey("ageGate.errorService");
      }
    } finally {
      if (mountedRef.current) setLaeuft(false);
    }
  }

  async function einwilligungSenden(gewaehlt: Zwecke) {
    if (laeuft) return;
    setFehlerState(null);
    setLaeuft(true);
    try {
      if (!user || user.isAnonymous) {
        // A guest has no durable server consent record. Never fabricate an evidenceId.
        // Session storage is UID-bound and must be confirmed before advancing.
        saveGuestConsent(user?.uid ?? "unauthed-session", gewaehlt, getGuestConsentStorage());
        onFertig?.();
        return;
      }
      const token = await getAuthToken();
      const res = await fetch("/api/einwilligung", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ zwecke: gewaehlt }),
      });
      const rawData: unknown = await res.json().catch(() => ({}));
      if (!mountedRef.current) return;
      const daten = rawData && typeof rawData === 'object' && !Array.isArray(rawData)
        ? rawData as { ok?: unknown; evidenceId?: unknown; einwilligung?: unknown; error?: unknown }
        : {};
      const evidenceId = typeof daten.evidenceId === 'string' ? daten.evidenceId : null;
      if (!res.ok) {
        setFehlerRaw(typeof daten.error === 'string' ? daten.error : "Die Einwilligung konnte nicht gespeichert werden.");
        return;
      }
      if (daten.ok !== true || !daten.einwilligung) {
        throw new Error('Die Einwilligungsentscheidung wurde nicht bestätigt.');
      }
      if (!evidenceId) {
        // The server did not supply auditable evidence. Preserve only the local
        // session preference; do not claim it authorizes optional server processing.
        saveGuestConsent(user.uid, gewaehlt, getGuestConsentStorage());
        onFertig?.();
        return;
      }
      const profile = await refreshProfile();
      if (!mountedRef.current) return;
      const persistedConsent = profile?.einwilligung;
      const persistedEvidenceId = persistedConsent && typeof persistedConsent === 'object' && !Array.isArray(persistedConsent)
        ? (persistedConsent as Record<string, unknown>).evidenceId
        : undefined;
      if (profile?.isAdult !== true || persistedEvidenceId !== evidenceId) {
        throw new Error('Der aktuelle Einwilligungsstand wurde nicht bestätigt.');
      }
      onFertig?.();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (err instanceof TypeError || (err instanceof Error && /fetch|network|Failed to fetch/i.test(err.message))) {
        setFehlerKey("ageGate.errorOffline");
      } else {
        setFehlerRaw(err instanceof Error ? err.message : "Die Einwilligung konnte nicht gespeichert werden.");
      }
    } finally {
      if (mountedRef.current) setLaeuft(false);
    }
  }

  const fieldDescribedBy = fehler ? "geb-hinweis geb-fehler" : "geb-hinweis";
  const isDayInvalid = invalidFields.includes("day");
  const isMonthInvalid = invalidFields.includes("month");
  const isYearInvalid = invalidFields.includes("year");

  return (
    <div className="min-h-[100dvh] bg-canvas flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md min-w-0">
        <div className="flex justify-end mb-4 min-w-0">
          <LanguageSwitcher />
        </div>
        {schritt === "alter" ? (
          <form onSubmit={alterSenden} noValidate>
            <h1 className="text-3xl font-serif text-ink mb-3 break-words">{t("ageGate.title")}</h1>
            <p className="text-muted mb-6">
              {t("ageGate.intro")}
            </p>

            <fieldset className="border-0 p-0 m-0 min-w-0" aria-describedby={fieldDescribedBy}>
              <legend className="block text-base font-medium text-ink mb-1">
                {t("ageGate.birthdateLabel")}
              </legend>
              <p id="geb-hinweis" className="text-sm text-muted mb-3">
                {t("ageGate.birthdateHint")}
              </p>

              <div className="grid grid-cols-1 min-[280px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.45fr)] gap-3 mb-2">
                <div className="min-w-0">
                  <label htmlFor="geb-tag" className="block text-sm font-medium text-ink mb-1.5">
                    {t("ageGate.dayLabel")}
                  </label>
                  <input
                    ref={tagRef}
                    id="geb-tag"
                    name="bday-day"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="bday-day"
                    maxLength={2}
                    value={tag}
                    onChange={(e) => {
                      setTag(e.target.value);
                      clearFieldError("day");
                    }}
                    aria-invalid={isDayInvalid}
                    aria-describedby={fieldDescribedBy}
                    className={`w-full min-h-11 min-w-11 px-3 py-3 rounded-2xl border bg-surface text-ink text-base tabular-nums focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-[3px] ${
                      isDayInvalid ? "border-warn" : "border-line-ui"
                    }`}
                  />
                </div>

                <div className="min-w-0">
                  <label htmlFor="geb-monat" className="block text-sm font-medium text-ink mb-1.5">
                    {t("ageGate.monthLabel")}
                  </label>
                  <input
                    ref={monatRef}
                    id="geb-monat"
                    name="bday-month"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="bday-month"
                    maxLength={2}
                    value={monat}
                    onChange={(e) => {
                      setMonat(e.target.value);
                      clearFieldError("month");
                    }}
                    aria-invalid={isMonthInvalid}
                    aria-describedby={fieldDescribedBy}
                    className={`w-full min-h-11 min-w-11 px-3 py-3 rounded-2xl border bg-surface text-ink text-base tabular-nums focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-[3px] ${
                      isMonthInvalid ? "border-warn" : "border-line-ui"
                    }`}
                  />
                </div>

                <div className="min-w-0">
                  <label htmlFor="geb-jahr" className="block text-sm font-medium text-ink mb-1.5">
                    {t("ageGate.yearLabel")}
                  </label>
                  <input
                    ref={jahrRef}
                    id="geb-jahr"
                    name="bday-year"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="bday-year"
                    maxLength={4}
                    value={jahr}
                    onChange={(e) => {
                      setJahr(e.target.value);
                      clearFieldError("year");
                    }}
                    aria-invalid={isYearInvalid}
                    aria-describedby={fieldDescribedBy}
                    className={`w-full min-h-11 min-w-11 px-3 py-3 rounded-2xl border bg-surface text-ink text-base tabular-nums focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-[3px] ${
                      isYearInvalid ? "border-warn" : "border-line-ui"
                    }`}
                  />
                </div>
              </div>
            </fieldset>

            {fehler && (
              <p id="geb-fehler" role="alert" className="text-base mt-2 mb-2 text-warn font-medium">
                {fehler}
              </p>
            )}

            <button
              type="submit"
              aria-disabled={laeuft ? "true" : undefined}
              aria-busy={laeuft ? "true" : undefined}
              className="w-full min-h-12 py-3.5 px-4 mt-4 rounded-2xl bg-accent text-on-accent font-medium text-base cursor-pointer focus-visible:outline-[3px] focus-visible:outline-accent focus-visible:outline-offset-[3px]"
            >
              {laeuft ? t("ageGate.checking") : t("ageGate.next")}
            </button>
          </form>
        ) : (
          <div>
            <h1 className="text-3xl font-serif text-ink mb-3">{t("consentGate.title")}</h1>
            <p className="text-muted mb-6">
              {t("consentGate.intro")}
            </p>

            <div className="space-y-3 mb-6">
              <Kasten
                id="ki"
                titel={t("consentGate.aiTitle")}
                text={t("consentGate.aiText")}
                an={zwecke.ki_auswertung}
                setzen={(v) => setZwecke((z) => ({ ...z, ki_auswertung: v }))}
              />
              <Kasten
                id="fehler"
                titel={t("consentGate.crashTitle")}
                text={t("consentGate.crashText")}
                an={zwecke.fehlerberichte}
                setzen={(v) => setZwecke((z) => ({ ...z, fehlerberichte: v }))}
              />
              <Kasten
                id="produktanalyse"
                titel={t("consentGate.analyticsTitle")}
                text={t("consentGate.analyticsText")}
                an={zwecke.produktanalyse}
                setzen={(v) => setZwecke((z) => ({ ...z, produktanalyse: v }))}
              />
            </div>

            <p className="text-muted text-base mb-6">
              {t("consentGate.detailsIntro")}{" "}
              <Link to="/rechtstexte/datenschutz" className="underline text-ink">{t("consentGate.privacyLink")}</Link>
              {" "}{t("consentGate.and")}{" "}
              <Link to="/rechtstexte/agb" className="underline text-ink">{t("consentGate.termsLink")}</Link>.
            </p>

            {fehler && (
              <p role="alert" className="text-base mb-3 text-warn">
                {fehler}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={laeuft}
                onClick={() => einwilligungSenden({ ki_auswertung: false, fehlerberichte: false, produktanalyse: false })}
                className="py-4 rounded-2xl border border-line-ui text-ink font-medium disabled:opacity-50"
              >
                {t("consentGate.none")}
              </button>
              <button
                type="button"
                disabled={laeuft}
                onClick={() => einwilligungSenden(zwecke)}
                className="py-4 rounded-2xl border border-line-ui text-ink font-medium disabled:opacity-50"
              >
                {t("consentGate.save")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Kasten({
  id, titel, text, an, setzen,
}: { id: string; titel: string; text: string; an: boolean; setzen: (v: boolean) => void }) {
  return (
    <div className="flex gap-3 items-start rounded-2xl border border-line-ui p-4">
      <input
        id={id}
        name={id}
        type="checkbox"
        checked={an}
        onChange={(e) => setzen(e.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 cursor-pointer"
      />
      <label htmlFor={id} className="flex-1 cursor-pointer text-ink font-medium">
        {titel}
        <span className="block text-muted text-base font-normal">{text}</span>
      </label>
    </div>
  );
}

export default EinwilligungUndAlter;
