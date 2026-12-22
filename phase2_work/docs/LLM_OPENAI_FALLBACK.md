# Optional OpenAI LLM fallback

**Status:** Implemented behind an opt-in feature flag; disabled by default. This is not a production approval.

## Provider boundary and request flow

Gemini remains the primary provider. The existing budgeted entry point in phase2_work/src/server/aiBudget.ts owns both provider attempts and retains request sanitization, the server-owned prompt boundary and daily per-user/global AI budget reservations. No endpoint may instantiate an OpenAI client or call OpenAI directly.

OpenAI is considered only when LLM_FALLBACK_ENABLED is true and the Gemini provider call fails with one of these transient conditions:

- A hard per-provider timeout or provider-originated abort (AbortError). Caller/request cancellation is not a fallback trigger.
- A recognized transport/network failure: ECONNRESET, ECONNREFUSED, EHOSTUNREACH, ENETUNREACH, EAI_AGAIN, ETIMEDOUT, recognized Undici connection/socket codes, or a recognized Fetch network TypeError. Unknown exceptions are not classified as network failures.
- HTTP 429, 500, 502, 503 or 504.

HTTP 400, 401, 403, all other non-listed HTTP statuses, missing/invalid configuration, local budget exhaustion, unsupported or multimodal payloads, Gemini safety/policy blocks, OpenAI refusal/content-filter blocks, empty/truncated responses, output-guard failures, malformed JSON and schema mismatches do not trigger a provider switch. An OpenAI failure is terminal; no third provider or recursive retry exists.

Caller cancellation is propagated to the active provider and terminates the route without dispatching a second provider request. Each provider attempt has a hard AbortController timeout. Gemini SDK retries are limited to one attempt so hidden retries do not bypass routing or budget policy.

## Output validation

The response schema remains application-owned and originates at the existing Gemini call site. Both providers use the same guardProviderOutput() and validateProviderSchema() functions from phase2_work/src/server/platform/aiPromptSecurity.ts through validateLlmJsonOutput(). JSON parse errors, non-object JSON, guard failures and schema mismatches fail closed. Invalid output is not repaired, coerced or inferred.

The OpenAI adapter currently supports only text-only Gemini contents with user/model roles and text parts. It rejects inline media, files, tools/function calls, unknown content keys and other multimodal shapes before any OpenAI HTTP request. This prevents silently dropping or changing task inputs.

## Environment

| Variable | Required | Default / rule |
| --- | --- | --- |
| LLM_FALLBACK_ENABLED | No | false; only literal true enables OpenAI routing. |
| OPENAI_API_KEY | Only when enabled | Runtime environment secret / Secret Manager; never commit or expose. |
| OPENAI_FALLBACK_MODEL | Only when enabled | Explicit Chat Completions-compatible model identifier; no application-side model default. |
| LLM_TIMEOUT_MS | No | 15000; accepted range 250–60000 ms per provider attempt. |

When the feature flag is false, neither OpenAI credential nor model configuration is required. Invalid timeout or feature-flag values are rejected. No .env.local, secret value, package dependency or lockfile change is required.

## Budget and observability

The existing daily user and global budget reservation runs before the Gemini request and again before the OpenAI request. A local budget reservation failure is outside the provider-routing catch and cannot be mistaken for an upstream outage. Reservations are not refunded after timeouts because upstream billing is uncertain.

Routing telemetry contains exactly these allowlisted technical fields: provider, model, fallbackUsed, fallbackReason and latencyMs. It must never include prompts, user content, account identifiers, request/response bodies, exception messages, API keys or credential-bearing objects. Logging is not allowed to change a request outcome.

## OpenAI API data controls

The adapter uses the Chat Completions endpoint with store:false. This disables application-state saving for an individual Chat Completion; it does not change abuse-monitoring retention and does not, by itself, establish Zero Data Retention (ZDR). OpenAI's current data-controls documentation lists /v1/chat/completions as ZDR-eligible subject to endpoint/capability limitations and organization/project approval. The same documentation states that abuse-monitoring logs may by default retain customer content for up to 30 days. Confirm current organization/project settings and exact endpoint capabilities before any live enablement.

### [PLANNED – NOT ENFORCED] OpenAI subprocessor / Go-Live prerequisite

OpenAI is a separate subprocessor for this optional route. Before enabling the fallback in staging or production, Privacy/Legal and the DPO must review and approve the processing purpose and lawful basis, required transparency/consent, minimization, retention, international transfers, subprocessors and the applicable OpenAI Data Processing Addendum (AVV/DPA). For EEA customers, the DPA effective 1 January 2026 identifies OpenAI Ireland Ltd. as the contracting party, subject to the actual agreement and customer circumstances; Legal must confirm applicability.

**Approved ZDR or a separately documented retention control explicitly accepted by the DPO is a Go-Live prerequisite.** Obtain evidence that ZDR is approved and enabled for the exact OpenAI organization/project and verify endpoint/capability eligibility. Do not infer ZDR from store:false, a model selection or the presence of an API key. Keep LLM_FALLBACK_ENABLED=false until contractual, organizational and technical approvals are recorded.

This requirement is documented but not technically enforced by the feature flag or adapter. The feature flag is an operational switch, not a consent, DPA, ZDR or legal-approval control.

## Verification

Run from phase2_work using the pinned toolchain and committed bun.lock:

    npm run typecheck
    npm run lint
    npm run test -- src/server/llmFallback.test.ts src/server/openAiFallback.test.ts src/server/aiBudget.test.ts
    npm run check:ai-provider-boundary
    npm run check:ai-prompt-security

The new provider tests use injected/mocked fetch and provider callbacks. They make no real API calls. The `npm run lint` script currently runs only `tsc --noEmit`; it is not an ESLint invocation. The current CI workflow does not execute ESLint, so ESLint remains a separate CI gap and no ESLint PASS is claimed. CI results must be evaluated on the exact Draft-PR head; a local result from another SHA is not transferable evidence.

## Official references

- OpenAI API data controls: <https://developers.openai.com/api/docs/guides/your-data>
- OpenAI Data Processing Addendum: <https://openai.com/de-DE/policies/data-processing-addendum/>

## Pull-request verification and rollout control

The Draft PR is not eligible for promotion until all applicable GitHub Actions checks complete successfully on the exact current PR head. Review the Enterprise CI and Compliance/Security Gate separately; a Vercel preview success is not a substitute for either. TypeScript, unit tests, compliance/static gates, Gitleaks, production dependency audit and build outcomes must be recorded with the head SHA they actually tested. A check from a prior head is not transferable evidence.

Before requesting approval:

- Confirm `npm run typecheck`, the two focused provider test files and `npm run check:enterprise` pass in the pinned app toolchain. Treat `npm run lint` only as the configured `tsc --noEmit` check; it does not close the separate ESLint-CI gap.
- Confirm the existing Gemini observability, OpenTelemetry provider boundary and the established `check-ai-provider-boundary.mjs` / `check-ai-prompt-security.mjs` gates remain intact.
- Review the full diff and generated CI evidence. Do not waive, weaken or delete existing gates to obtain a pass.
- Keep the flag false through development, review and deployment preparation. Enabling it requires a separately approved change and all privacy/legal Go-Live prerequisites above.
- Recheck that the feature branch is based on the intended current `main` head before merge. Rebase/update is a reviewed change; never merge this Draft automatically.

A failed or skipped gate is not a pass. Any exception requires explicit documented risk acceptance from the accountable owner; there is no exception for the AVV/DPA/ZDR Go-Live prerequisite.
