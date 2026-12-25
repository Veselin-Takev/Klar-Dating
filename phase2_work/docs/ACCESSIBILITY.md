# Accessibility Standard

Klar targets WCAG 2.2 level AA. Accessibility is a release requirement, not a one-time certification.

## Automated release gates

Every pull request and release must pass:

- TypeScript and component tests.
- `npm run check:kontrast` for governed design tokens.
- `npm run test:a11y` for Axe WCAG A/AA checks, 320 CSS-pixel reflow, and visible keyboard focus.
- The complete Playwright suite, which also executes the accessibility specification.

Automated tools detect only a subset of accessibility defects. A green build is necessary evidence, but is not by itself a WCAG conformance claim.

## Manual acceptance matrix

Complete this matrix for each material user-flow or design-system change and before every production release.

| Area | Required verification | Environments |
|---|---|---|
| Keyboard | All functions reachable; logical order; no trap outside modal dialogs; Escape closes dismissible dialogs; focus is never obscured | Chrome, Firefox, Safari |
| Screen reader | Names, roles, states, errors, headings, landmarks, live regions, dialog entry/exit | NVDA + Chrome, VoiceOver + Safari |
| Reflow and zoom | No loss of content/function at 200% and 400%; 320 CSS-pixel width without two-dimensional scrolling except essential content | Desktop browsers |
| Visual | Text/non-text contrast, focus appearance, dark mode, forced-colors mode, information not conveyed by color alone | Light, dark, Windows High Contrast |
| Motion | Functionality with reduced motion; no unexpected motion or flashing | `prefers-reduced-motion: reduce` |
| Input | Touch targets at least 24 by 24 CSS pixels; labels usable by voice input; errors identified with recovery guidance | Mobile viewport and speech input |
| Cognitive | Instructions are consistent; time limits can be extended or are absent; authentication does not rely on memory puzzles | Critical journeys |

The reviewer stores date, build SHA, browser/assistive-technology versions, tested flows, defects, and evidence link in the release record. A person other than the implementer signs off critical journeys.

## Critical journeys

1. Sign in, guest entry, and account creation.
2. Onboarding including interests, music preferences, email validation, save error, and completion.
3. Profile discovery, matching, chat, and safety/reporting.
4. Consent, privacy, legal updates, data export, and account deletion.
5. Offline, server error, authorization error, empty, and loading states.
6. Payment and identity verification where enabled.

## Defect policy

- **Blocker:** A critical journey cannot be completed with keyboard or supported assistive technology. No release.
- **High:** WCAG A/AA failure with no practical workaround. Fix before release.
- **Medium:** Degraded experience with a reliable workaround. Owner and deadline required.
- **Low:** Usability improvement beyond the current conformance baseline. Track in the accessibility backlog.

Regressions receive the same incident and rollback treatment as other production defects. Accessibility-related customer reports must be triaged with an accessible contact channel.

## Conformance evidence

A public WCAG conformance statement or VPAT/ACR requires a completed manual matrix and an independent audit of the production build. Record the exact product version, scope, exclusions, supported user agents, known issues, and remediation dates. Re-audit after material framework, navigation, authentication, or design-system changes.

## Manual release evidence

For manual accessibility evidence, use `docs/accessibility-evidence.template.json` as the starting record. Its canonical contract is `schemaVersion: 2` and a top-level deployment `environment` of `preview`, `staging`, or `production`. Preview is a separate **non-release** context: evidence marked `preview` validates only when the trusted expected environment is also `preview`; it can never satisfy a staging or production evaluation and cannot grant release or production approval.

Relative `--evidence-path` values resolve against the directory from which npm was originally invoked (`INIT_CWD`). Absolute paths remain supported. If `INIT_CWD` is unset or blank (for example, direct `bun` or `tsx` execution), relative paths fall back to `process.cwd()`.

From the repository root, validate a completed record with all six explicit inputs:

    npm --prefix phase2_work run a11y:evidence -- --evidence-path phase2_work/path/to/completed-accessibility-evidence.json --expected-build-sha <exact-40-char-build-sha> --expected-environment production --approved-evidence-hosts evidence.example.com --evidence-not-before 2026-09-29T00:00:00Z --evidence-not-after 2026-09-29T23:59:59Z

The direct invocation from `phase2_work/` shown below is also supported. A bare repository-root invocation without `--prefix phase2_work` is not currently supported because the repository root has no `node_modules/tsx` installation (Linux CI: exit 127, `sh: 1: tsx: not found`).

From `phase2_work/`, pass the path relative to `phase2_work/`:

    npm run a11y:evidence -- --evidence-path path/to/completed-accessibility-evidence.json --expected-build-sha <exact-40-char-build-sha> --expected-environment production --approved-evidence-hosts evidence.example.com --evidence-not-before 2026-09-29T00:00:00Z --evidence-not-after 2026-09-29T23:59:59Z

Use a comma-separated list of exact hostnames for `--approved-evidence-hosts`; wildcards, empty host lists, missing arguments, and unbounded time windows are rejected. The expected environment and time bounds must be trusted inputs for the evaluation, not copied blindly from the evidence file. The validator requires the evidence buildSha to match the exact build SHA, a declared scope, a reviewer independent from the implementer, all seven canonical manual matrix areas marked `pass` with notes and approved HTTPS evidence links, and no unresolved Blocker/High findings. A template or partially completed record intentionally fails.

This structure follows the current W3C evaluation approach: define evaluation scope, identify representative functionality, perform human evaluation with relevant assistive technology, and report findings. Automated tools remain supplementary and cannot establish conformance on their own.

References:

- W3C WCAG-EM 2.0 overview: https://www.w3.org/WAI/test-evaluate/conformance/wcag-em/
- W3C accessibility evaluation report template: https://www.w3.org/WAI/test-evaluate/report-template/
- WCAG 2.2 conformance guidance: https://www.w3.org/WAI/WCAG22/Understanding/conformance

## Automated WCAG 2.2 AA gate — age gate and primary navigation

The Playwright suite uses the shared `tests/e2e/helpers/axe.ts` AxeBuilder helper with `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, and `wcag22aa` tags. Failures report the rule ID, impact, target selector, help text, and help URL. The dedicated `test:a11y` command covers the public entry, existing critical accessibility journeys, the three-field age gate, and desktop/mobile primary navigation.

The age gate uses separately labelled day, month, and year fields. Each field exposes `aria-invalid` and points via `aria-describedby` to the announced `role="alert"` error when validation or the server rejects the date. Browser tests cover invalid calendar dates and a deterministic underage API rejection without creating or locking a real account.

Keyboard coverage verifies the age-gate Tab sequence, visible `:focus-visible` indication, forward and reverse exit from the form, six primary-navigation links in desktop and mobile layouts, sequential keyboard focus, and exit from the navigation in both directions.

### Axe findings baseline policy

The gate has no blanket rule exclusions or implicit baseline. Every WCAG A/AA finding fails the test. If a pre-existing finding must be temporarily carried, record an explicit entry in the accessibility backlog with rule ID, impact, exact target selector, affected route/viewport, owner, tracking issue, rationale, and expiry/remediation date. The exception must match only that exact finding; new selectors, impacts, rules, or routes remain blocking. Remove the entry when fixed. Do not weaken the Axe tags, suppress an entire rule, or skip the journey to obtain a green build.

Automated Axe results are supplementary evidence and do not replace the manual keyboard and assistive-technology matrix above.

## Expanded WCAG 2.2 AA automation

The A11y gate is a full-document scan, not a component/selector-only scan. The shared AxeBuilder helper always runs the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, and `wcag22aa`. It does not disable rules, exclude regions, or apply a blanket baseline. Before each scan it waits for the application theme when a React app root is present, waits for running finite CSS/Web Animations API animations, and then requires a 1.2-second quiet window for class/style mutations across the document. The quiet window captures requestAnimationFrame-driven Motion animations that may update inline styles without appearing in document.getAnimations(); a 10-second ceiling fails closed if visual mutations do not settle. Infinite animations do not block the scan. Standalone public legal/contract pages without the React app root still receive the same full-document Axe scan. Failure output is sorted deterministically by rule ID, impact, target selector, and description, and includes the rule ID, impact (`critical`, `serious`, `moderate`, or `minor`), target selector, description, help text, and `helpUrl`.

### Automated route and state matrix

`tests/e2e/a11y-routes.spec.ts` exercises the concrete route instances corresponding to the app route definitions:

- Dashboard, Chats, Chat detail, AI Coach, Tips, Profile, Klar Plus, Milestones, Rituals, Safety Center, Verification, and Admin dashboard.
- Legal text detail and index; contract action and index; wildcard/not-found redirect.
- Every route case is loaded at a 320 CSS-pixel viewport, checked for horizontal page overflow, and scanned as a full document. Protected routes use the emulator-backed guest flow; the public legal/contract routes are opened directly.

The age/consent coverage checks visible Day/Month/Year labels, persistent help text, `aria-invalid`, the combined `aria-describedby` relationship, and the announced `role="alert"` for invalid dates and a deterministic underage API rejection. The request is intercepted in the browser test; it does not create or lock a real underage account.

Keyboard coverage verifies forward and reverse age-form traversal, visible `:focus-visible`, keyboard activation of SPA navigation, focus transfer to `main#inhalt`, and modal initial focus, focus containment while open, Escape closure, and exit from the dismissed dialog. The profile `Reiterleiste` has focused DOM tests for tablist naming, selected state, roving tabindex, panel relationships, ArrowLeft/ArrowRight, Home, and End.

At 320 CSS pixels the browser suite checks horizontal overflow on the document, body, application root, and main content. It also checks the six mobile navigation targets against Klar's stricter 44x44 CSS-pixel touch-target policy. Axe's WCAG 2.5.8 rule remains enabled and independently enforces the applicable 24x24 CSS-pixel criterion and its exceptions. A 320 CSS-pixel viewport is the automated reflow proxy for a 1280 CSS-pixel layout at 400% zoom; real browser zoom remains part of manual acceptance.

### Commands

From the repository root:

    cd phase2_work
    bun run test:a11y

The command runs the LanguageSwitcher and Reiterleiste Testing Library suites first, then Playwright's public-entry, age-gate, onboarding/consent, modal/navigation, and route-matrix suites. In CI, the independent `WCAG 2.2 AA Accessibility Gate` job installs frozen dependencies, Java 21 for the local Firebase Emulator process, Chromium and OS dependencies, then runs the same command. It is independent of the serial Typecheck/Build/Browser Acceptance job so an unrelated failure does not silently skip A11y.

### Finding baseline and exception control

The default baseline is empty: every Axe violation is blocking. No existing rule or page is suppressed. A pre-existing finding may be carried only as an explicit, individually scoped, expiring exception record containing all of the following: rule ID, impact, exact target selector, route, viewport, reproducible evidence, rationale, accountable owner, tracking issue, remediation milestone, and expiry date. An exception must match only that exact node/selector and must never suppress a whole rule, component, route, viewport, or new occurrence. Expired, incomplete, duplicate, or unowned exceptions fail the gate. There is no implicit grandfathering.

The known onboarding Browser Acceptance failure is not an A11y baseline exception. It remains a separate CI finding and is neither skipped, retried nor weakened by this suite.

Automated tests cannot prove WCAG conformance. Manual 200%/400% browser zoom, screen-reader use (NVDA/VoiceOver), real keyboard-only journeys, forced-colors, reduced-motion behavior, voice input, and touch-device checks remain mandatory before a conformance claim or production release.
