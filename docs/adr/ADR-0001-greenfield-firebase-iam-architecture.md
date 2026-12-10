# ADR-0001: Greenfield Firebase & GCP IAM-Architektur

- **Datum:** 2026-12-10
- **Status:** Accepted
- **Entscheider:** Veselin Takev

## Kontext
Die bisherigen Prototyp- und Entwicklungsprojekte (`klar-app-prod-2026`, `striped-antler-500815-e6`, `project-0f0650fd`) liefen unter dem persönlichen Konto `veselin8606@gmail.com` mit einer eingecheckten `firebase-applet-config.json`. Für einen DSGVO-konformen Betrieb mit sauberer Trennung von Eigentümerschaft, Abrechnung und operativer Entwicklung wird die Cloud-Infrastruktur als Clean Greenfield neu aufgesetzt.

## Entscheidung
1. **Identitäts- & Rollentrennung (Least Privilege):**
   - `klar.app.admin@gmail.com` fungiert ausschließlich als Projekt-Owner und Billing-Administrator (geschützt durch 2FA und isoliertes Browser-Profil).
   - `veselin.takev@gmail.com` erhält delegierte IAM-Entwickler-/Deploy-Rechte ohne Billing-Eigentümerschaft.
2. **EU-Datenresidenz:** Alle primären Firebase- und Cloud-Run-Ressourcen werden in `europe-west3` (Frankfurt) betrieben.
3. **12-Factor Konfiguration & Secret Manager:**
   - Öffentliche Client-Konfiguration wird ausschließlich über `VITE_FIREBASE_*` Umgebungsvariablen geladen (mit automatischem `demo-klar`-Fallback für lokale Emulatoren und Vitest).
   - Server-Secrets (Gemini API, Stripe, Didit, SendGrid) werden ausschließlich im GCP Secret Manager gespeichert und zur Laufzeit injiziert.
4. **Stilllegung Legacy-Konto:** Nach Abschluss von Staging-Deployment und E2E-Abnahme wird das Billing-Konto unter `veselin8606@gmail.com` endgültig geschlossen.

## Konsequenzen
- Keine projektgebundenen JSON-Dateien (`firebase-applet-config.json`, `.firebaserc`) im Git-Repository.
- Reproduzierbare Multi-Environment-Deployments (`demo-klar` lokal, `klar-dating-staging`, später `klar-dating-prod`) ohne Code-Änderungen.