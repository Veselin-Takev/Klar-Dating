# GitHub Security Posture Audit — Klar-Dating

**Audit date:** 2026-12-19  
**Method:** Read-only GitHub REST inspection and workflow/configuration review  
**Repository:** `Veselin-Takev/Klar-Dating`  
**Reviewed main SHA:** `92029937f76d5ba0de4fcb0f8f997fccc880087c`  
**Decision:** Documentation-only findings; no settings, permissions, branches on main, cloud resources or production systems changed.

## Executive summary

The repository has meaningful baseline controls: an active branch ruleset, required strict CI status, owner CODEOWNERS, read-only permissions in the main CI workflow, full-SHA action references in the inspected workflows, and weekly Dependabot update configuration.

The most material confirmed governance gap is that the active ruleset requires **zero approving reviews**, does not require CODEOWNERS approval and does not require review-thread resolution. Security settings, collaborator inventory, deploy keys, Actions account/repository settings and production Environment protections could not be verified through the available read-only integration. They must be treated as **unknown**, not enabled or disabled.

The repository is public and allows forking. No license metadata was detected. Published source can be copied regardless of reviewer permissions; public visibility does not itself grant an open-source license.

## 1. Repository and branch controls

| Check | Evidence | Result |
| --- | --- | --- |
| Visibility | Repository API: `private=false`, `visibility=public` | Confirmed public |
| Forking | Repository API: `allow_forking=true` | Confirmed enabled |
| License metadata | Repository API: `license=null` | No license detected |
| Default branch | `main` | Confirmed |
| Ruleset | ID `25756841`, `main – CI und PR-Pflicht` | Active |
| Ruleset targets | `refs/heads/main`, `refs/heads/release/*` | Confirmed |
| Branch deletion / non-fast-forward | Rules `deletion`, `non_fast_forward` | Blocked by ruleset |
| Required status check | `validate`, strict policy | Required |
| Required approvals | `required_approving_review_count=0` | **Gap** |
| CODEOWNERS approval | `require_code_owner_review=false` | **Gap** |
| Conversation resolution | `required_review_thread_resolution=false` | **Gap** |
| Bypass actors | Empty; connected identity cannot bypass | Confirmed in ruleset response |
| Legacy branch protection | Detail endpoint 403; branch response showed legacy protection enforcement off | Not independently inspectable; active ruleset is the observed control |

The current ruleset is useful but does not enforce an independent review. CODEOWNERS ownership alone is not independent approval.

## 2. CODEOWNERS

A root `CODEOWNERS` file exists. It assigns `@Veselin-Takev` as owner for the repository and sensitive areas including `.github/`, application/server paths, Firestore and Storage rules, retention scripts and release artifacts.

**Interpretation:** This documents technical ownership and routes ownership review to the project owner. It does not create an independent security reviewer, privacy reviewer or second-person approval.

## 3. Workflow security review

### Main CI — `.github/workflows/ci.yml`

Observed:

- Triggers on `push` to `main` and `pull_request`.
- Workflow permission is `contents: read`.
- Checkout uses a full commit SHA and `persist-credentials: false`.
- Inspected Actions are pinned to full commit SHAs.
- No `pull_request_target` or `workflow_run` trigger was present in the inspected CI file.

Positive: least-privilege read-only token at workflow level and checkout credential persistence disabled.

### Enterprise Compliance & Security Audit — `.github/workflows/enterprise-compliance-audit-gate.yml`

Observed:

- Triggers on pushes to `main` / `release/*`, pull requests to `main`, and manual dispatch.
- Workflow-level permission is `contents: read`.
- Audit job adds `pull-requests: write` to publish or update an audit result comment.
- Checkout is pinned to a full commit SHA.
- Gitleaks scans the selected commit range; dependency audit and production build are included.
- Inspected action references use full commit SHAs.

Assessment: the write permission has an identifiable business purpose and is scoped to the audit job. Keep it job-scoped; do not elevate workflow-wide permissions. Confirm fork PR behavior and ensure no untrusted pull-request content can access secrets or privileged tokens.

### Release — `.github/workflows/release.yml`

Observed:

- Triggered by version tags matching `v*.*.*`.
- Uses GitHub Environment `production`.
- Workflow-level permissions include `contents: read` and `packages: write`.
- Release job requests `actions: read`, `packages: write`, `id-token: write`, `attestations: write` and `artifact-metadata: write`.
- Workflow runs a production approval preflight, checks exact-commit CI, builds/publishes a GHCR container, generates attestations/SBOM and uploads release evidence.

Assessment: this is a high-impact publication workflow. The Environment's required reviewers, allowed deployment refs, environment variables and secrets were not visible to this audit. Treat those protections as unverified. No tag was created and no release workflow was triggered.

### Other inspected workflow/configuration files

- `.github/workflows/dependency-lock-refresh.yml`
- `.github/workflows/llm-evaluation.yml`
- `.github/workflows/stale.yml`

The inspected references used full commit SHAs. This was a targeted source review, not a complete semantic audit of every command, action input or transitive dependency.

## 4. Dependency management

`.github/dependabot.yml` configures weekly updates for:

- GitHub Actions;
- Bun dependencies in `/phase2_work`;
- npm dependencies in `/phase2_work/functions`;
- Docker dependencies in `/phase2_work`.

This is a positive baseline. It does not prove Dependabot alerts, dependency graph, security updates, vulnerability triage SLAs or dependency review enforcement are enabled.

## 5. Settings that remain unverified

The available integration did not permit verification of:

- Repository collaborators and teams;
- Installed GitHub Apps, deploy keys and fine-grained personal access tokens;
- Actions general settings, inherited organization/enterprise Actions policies, allowed-actions policy, required-workflow policy and default token permissions;
- Fork pull-request workflow restrictions and approval policy;
- Secret-scanning alert inventory, enabled custom patterns and historical alert disposition. GitHub documents that secret scanning runs automatically for public repositories; this audit could not inspect the repository's alert queue or coverage details.
- Push Protection status and bypass history;
- Dependency graph, Dependabot alerts/security updates and dependency review;
- Code Scanning / CodeQL configuration;
- GitHub Environment `production` required reviewers, deployment branch restrictions, variables and secrets;
- Detailed legacy branch protection.

Do not infer a secure state from unavailable endpoints. An owner-side Settings review is required.

## 6. Prioritized remediation plan

| Priority | Action | Required evidence | Status |
| --- | --- | --- | --- |
| P0 | Review collaborators, teams, Apps, deploy keys and tokens | Dated access inventory | Open / unverified |
| P0 | Inspect Actions policies, default token permissions, allowed actions and required workflows | Repository + inherited org/enterprise settings evidence | Open / unverified |
| P0 | Verify fork-PR workflow approval policy and ensure untrusted code receives no secrets/write token | Settings evidence + workflow threat review | Open / unverified |
| P0 | Verify Secret Scanning and Push Protection | Security settings + alert review | Open / unverified |
| P0 | Scan current tree and Git history for secrets | Redacted scan report; rotate any exposed credentials | Open / unverified |
| P0 | Verify production Environment required reviewers, deployment branch/tag restrictions, environment secrets/variables and protection rules | Environment settings evidence | Open / unverified |
| P0 | Verify cloud OIDC trust policy for release job (audience, subject, repository/ref/environment scope and issuer); no cloud-side verification performed | Redacted trust-policy evidence and exact workflow identity | Open / unverified |
| P1 | Propose independent approval and review-thread resolution rules | Reviewed ruleset proposal and post-change evidence | Confirmed gap; no mutation |
| P1 | Keep CODEOWNERS review requirement distinct from independent review | Policy + ruleset evidence | Open |
| P1 | Verify dependency graph, Dependabot alerts and security updates | Settings and alert inventory | Open / unverified |
| P1 | Verify dependency review and CodeQL/code scanning availability | Workflow/configuration and alert evidence | Open / unverified |
| P1 | Decide licensing and external contribution IP terms | Documented legal/licensing decision | Open |
| P2 | Periodic access/security review cadence | Dated review records | Open |

## 7. Non-actions and governance boundaries

This audit:

- did not change repository Settings, rulesets, branch protections or permissions;
- did not invite Melchior or any other reviewer;
- did not add collaborators or grant write access;
- did not read or expose secret values;
- did not run a secret scan against local history;
- did not change workflows, dependencies or lockfiles;
- did not create a release tag, deploy, access cloud resources or modify production;
- did not close any P0 or Go-Live issue.

`productionApproved=false`; production remains **NO-GO**. All existing P0 and Go-Live issues remain OPEN unless separately changed by the owner.

## 9. Current best-practice delta and owner decisions

GitHub's current repository guidance recommends, at minimum for public repositories,
Dependency Graph, Dependabot alerts, Secret Scanning, Push Protection and Code
Scanning. GitHub documents that Secret Scanning runs automatically for public
repositories. This audit could not inspect Klar's alert queue, pattern coverage or
bypass history; those operational details remain **unverified**. Dependency Graph,
Dependabot alerts, Push Protection and Code Scanning settings also remain
**unverified**, not presumed enabled. GitHub also recommends `SECURITY.md` and
private vulnerability reporting.

| Control / improvement | Why it matters | Owner action | Evidence to retain |
| --- | --- | --- | --- |
| Dependency graph + Dependabot alerts | Identifies known vulnerable dependencies | Verify both settings; dependency graph is a prerequisite for Dependabot alerts | Settings snapshot and alert triage record |
| Dependabot security updates | Turns relevant alerts into proposed remediation PRs | Verify enabled and establish response SLA | Settings evidence and sample alert/PR |
| Secret Scanning + Push Protection | Detects existing leaked credentials and blocks supported new secret pushes | Verify repository push-protection status and bypasses; review the secret-scanning alert queue and pattern coverage | Dated settings and redacted alert inventory |
| Code Scanning / CodeQL | Detects code and workflow weaknesses | Verify default setup or reviewed workflow; triage findings | Workflow/configuration and alert evidence |
| Private vulnerability reporting | Enables coordinated disclosure without public exploit details | Verify enabled and test disclosure instructions without submitting a live vulnerability | Settings evidence and SECURITY.md contact route |
| Dependency Review gate | Detects vulnerable dependency changes before merge | Assess compatibility with Bun/npm/Docker manifests; propose PR gate separately | Sample PR output and reviewed policy |
| Workflow dependency lockfile | Stronger than standalone SHA pins because it locks direct and transitive actions; GitHub's current setup guide lists GitHub Enterprise Cloud as the eligible product | Verify plan eligibility first. If unavailable, retain full-SHA pins and Dependabot; if eligible, pilot the generated lockfile on a dedicated branch and validate every workflow before adoption | Eligibility evidence, generated lockfile, CI proof and reviewed diff |
| Production Environment protection | Prevents unreviewed publication | Verify required reviewers, allowed refs, secrets and deployment history | Environment configuration evidence |
| Artifact provenance | Connects release artifacts to validated source | Verify SBOM, attestations, source SHA and identity; do not infer trust from artifact existence alone | Attestation verification and release evidence |

### Workflow hardening notes

- Keep `GITHUB_TOKEN` read-only by default and add write permissions only to the
  job that needs them. Actions can access the token through the `github.token`
  context even when it is not explicitly passed as an input; review every action
  and minimize token permissions at workflow and job level.
- Inspect repository-level and inherited organization/enterprise Actions Policies:
  allowed actions, required workflows, event restrictions and workflow execution
  protections. Treat an unavailable settings endpoint as **unverified**, not as
  evidence that default protections are active.
- For public-repository fork PRs, verify the approval policy for outside
  contributors. Keep untrusted PR execution on `pull_request` with read-only
  token/no secrets; do not check out or execute fork-controlled code in a
  privileged `pull_request_target` or `workflow_run` context.
- Avoid privileged `pull_request_target` and `workflow_run` triggers unless
  specifically justified. Never execute untrusted fork code with privileged
  credentials.
- Continue full-SHA pinning until a tested workflow dependency-lockfile process
  is adopted. Do not downgrade to mutable tags.
- Confirm release Environment approval and deployment ref restrictions before
  any production release. Environment secrets must remain inaccessible until
  approval where required; verify the actual plan/visibility support and settings.
- The release job requests `id-token: write`. Before any use of cloud federation,
  verify the cloud-side OIDC trust relationship independently: pin the expected
  issuer and audience and tightly scope subject/repository/ref/environment (and
  reusable-workflow identity where supported). Prefer short-lived OIDC credentials
  over long-lived cloud secrets. No cloud/IAM trust policy was read or changed.

### Solo-operator review control

A single-owner repository may not have an independent approver available for
every change. Do not manufacture an approval or treat the owner's own CODEOWNER
approval as independent. For security-sensitive changes, obtain qualified
external review where feasible. If an exception is unavoidable, document exact
SHA, compensating tests/scans, residual risk and owner acceptance. This does not
grant production approval.

### NIST publication status

NIST SP 800-218 SSDF 1.1 remains the final baseline referenced here. NIST
SP 800-218 Rev. 1 / SSDF 1.2 was published as an Initial Public Draft on
2025-12-17, with comments due 2026-01-30; it is not a final standard. Track it
as draft guidance only and do not claim certification or conformance to it.

## 8. Actions policy, fork trust boundaries and release identity — 2026-12-20

This section adds a control-level review based on current GitHub Actions security
guidance. It does **not** assert that inaccessible repository or account settings
are enabled.

### Actions policies and token boundaries

The available GitHub read-only integration did not expose the repository Actions
settings or inherited organization/enterprise policy. Therefore the following
remain **unverified**:

- allowed-actions policy (including whether actions are restricted to selected
  creators or immutable references);
- required workflows and organization/enterprise policy inheritance;
- event/workflow execution restrictions and fork-PR approval policy;
- repository default GITHUB_TOKEN permissions and whether Actions may create
  or approve pull requests.

The source review of workflow YAML is not a substitute for these settings.
GitHub documents that actions can access GITHUB_TOKEN through the github.token
context even if the workflow does not explicitly pass the token to the action.
Consequently, least privilege must be enforced in workflow/job permissions and
action code must be treated as trusted executable code.

For public-repository fork PRs, verify the outside-contributor approval policy.
Keep untrusted PR workflows on the restricted pull_request model; do not
execute fork-controlled code in a privileged pull_request_target or
workflow_run context. The targeted source review found no such trigger in
.github/workflows/ci.yml; this is not a complete audit of every workflow or
the repository's Actions settings.

### Production Environment and OIDC

The release workflow targets Environment production and requests
id-token: write. The Environment's required reviewers, deployment branch/tag
restrictions, secrets, variables and protection rules remain **unverified**.
The cloud-side OIDC trust relationship is also **unverified** because this audit
is not authorized to inspect or change cloud/IAM resources.

Before any release is considered, an owner-side evidence review must confirm:

- Environment required reviewers and allowed deployment refs are configured
  consistently with the production approval policy;
- environment secrets are only exposed to approved deployment jobs;
- OIDC trust pins the expected issuer and audience and restricts the subject to
  the intended repository and deployment ref/environment; include reusable
  workflow identity constraints where supported by the cloud provider;
- short-lived OIDC credentials are used instead of long-lived cloud keys.

No settings were changed, no OIDC token was requested, and no cloud/IAM resource
was accessed.

### Exact-head CI evidence — 2026-12-19

Both workflow runs below reported the same PR head
a1e15b5ac7641d7eaffa1eb6e07ff69d40a753b2:

- Enterprise Compliance & Security Audit Gate #290: **success**.
- Klar Enterprise CI #2460: **failure** in Browser Acceptance.

The CI failure is a real accessibility regression signal, not a documentation
or runner setup failure. Browser Acceptance reported 34 passed and 1 failed
Playwright test: tests/e2e/cuj-accessibility.spec.ts, CUJ 5 (onboarding age/
consent and dashboard views). axe reported serious WCAG A/AA color-contrast
violations, including observed contrast ratios of 1.01:1 and 1.06:1 against
the expected 4.5:1 for normal text. The job uploaded diagnostic artifact
browser-diagnostics-50550206133-1 (artifact ID 17335420593).

Disposition:

- Do not waive, skip or weaken the accessibility assertion.
- Do not treat the successful audit gate as overriding the failed main CI.
- Create a separate, narrowly scoped accessibility remediation workstream;
  identify the affected UI states and color tokens, fix contrast while preserving
  the design system, then rerun the focused test and full required CI.
- This documentation PR contains no application/test changes. Its own exact-head
  CI must pass before any merge decision.

## 9. External code-review baseline and exact-head validation — 2026-12-20

### Selected code-review target

The reviewer request to skip prose/documentation is mapped to the actual
application-code change in [PR #445](https://github.com/Veselin-Takev/Klar-Dating/pull/445),
not documentation-only PR #446.

| Evidence | Exact value |
| --- | --- |
| Current `main` / merge commit | `92029937f76d5ba0de4fcb0f8f997fccc880087c` |
| PR #445 head before merge | `0ce8074366d51cb4a67227b87f2f8622464a4127` |
| PR #445 base | `16e27c4e6bc1ae09cc6fda2e3af4e085c9572ba5` |
| PR #445 scope | 7 files; Firebase auth middleware extraction/hardening and focused tests/scripts |
| Dependency / lockfile changes | None |
| PR #445 exact-head CI | Klar Enterprise CI #2429: success; Enterprise Compliance & Security Audit Gate #259: success |
| Review mode | Public-source, read-only, findings-only; no collaborator invitation required |

Review the PR #445 code diff only. Prioritize token revocation and error
classification, account-deletion fail-closed behavior, verified Firebase UID /
session UID binding, global API auth-boundary wiring and exemptions, safe
logging, negative-path coverage, and any authorization or tenant-isolation
regression. Findings must cite the exact SHA and file/line. Do not treat
successful CI as independent review or release approval.

### PR #446 documentation validation

PR #446 remains a Draft documentation-only PR with exactly four documentation
paths; it contains no application/runtime code or tests. Its latest exact head
is `09928b9f0d3b53d68940cf2670090b2560bfb4f1`, base
`92029937f76d5ba0de4fcb0f8f997fccc880087c`, 15 commits ahead and 0 behind
at the time of this check.

Latest exact-head workflow evidence:

- [Enterprise Compliance & Security Audit Gate #292](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50552394614): **success** (run ID `50552394614`).
- [Klar Enterprise CI #2462](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50552394567): **in progress** at the latest observation; Browser Acceptance was the active step. Do not mark the required CI as passed until the run completes successfully.

The preceding exact head `c6e07ea9d5eafef3b1cf75b0d1101d6fe0ad1cfc` passed both Klar Enterprise CI #2461 and Enterprise Compliance & Security Audit Gate #291. The earlier accessibility failure on prior head `a1e15b5ac7641d7eaffa1eb6e07ff69d40a753b2` remains historical evidence and must not be erased from the record.

The audit gate and CI are separate signals; both are required on the same exact head. PR #446 has not been merged. These documentation checks do not change production approval or close any P0 / Go-Live gate.

## 9.1 Final exact-head validation — 2026-12-20

The previous subsection records an earlier observation and is superseded by this
final poll. PR #446 head
`adb890a5b2bd0583e853c42e455098d5bb9e6bc5` was checked directly:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2463 | [50552983632](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50552983632) | **success** |
| Enterprise Compliance & Security Audit Gate #293 | [50552983607](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50552983607) | **success** |

Both runs are associated with the same exact head SHA. This supersedes the
earlier pending/in-progress status recorded for that SHA. Prior-head successes
remain historical and are not used as substitutes.

At this validation:

- PR #446 is open, Draft, and not merged.
- GitHub reports `mergeable=true`.
- Base `main` is `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Compare reports 16 commits ahead and 0 behind.
- Exactly four documentation paths are changed: `CONTRIBUTING.md`,
  `SECURITY.md`, `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md`, and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

This is CI/audit validation only. It is not independent security review,
production approval, or authorization to merge. The PR remains Draft pending
owner review and any required governance decisions. Production remains NO-GO.

## 9.2 Final exact-head validation — 2026-12-20

A follow-up poll confirms both required workflows completed successfully on
the exact PR #446 head
`ffc0c29eaee90032508d33bc70a18bcfc090893b`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2464 | [50554325941](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50554325941) | **success** |
| Enterprise Compliance & Security Audit Gate #294 | [50554325966](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50554325966) | **success** |

Both results belong to the same exact head SHA. This supersedes the queued
status recorded immediately after the documentation update in the PR
description. It does not replace independent security review or establish
production approval.

PR #446 remained open and Draft at the time of this validation. The branch
was 17 commits ahead and 0 behind the base `main` at
`92029937f76d5ba0de4fcb0f8f997fccc880087c`, with exactly four documentation
paths changed. The follow-up documentation update itself creates a new head;
its required workflows must be validated independently before any merge
decision. Prior-head successes must never be represented as validation of a
newer SHA.

## 10. References

- GitHub, [Best practices for repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/best-practices-for-repositories)
- GitHub, [Protecting against security threats](https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats)
- GitHub, [Managing security and analysis settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-security-and-analysis-settings-for-your-repository)
- GitHub, [Secret scanning](https://docs.github.com/en/code-security/concepts/secret-security/secret-scanning)
- GitHub, [Push protection](https://docs.github.com/en/code-security/concepts/secret-security/push-protection)
- GitHub, [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- GitHub, [Managing GitHub Actions settings for a repository](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
- GitHub, [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
- GitHub, [OpenID Connect reference](https://docs.github.com/en/actions/reference/security/oidc)
- GitHub, [Workflow dependency lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)
- GitHub, [Locking action dependencies in a repository's workflows](https://docs.github.com/en/actions/how-tos/secure-your-work/lock-workflow-dependencies)
- NIST, [SP 800-218 SSDF 1.1 — final](https://csrc.nist.gov/pubs/sp/800/218/final)
- NIST, [SP 800-218 Rev. 1 / SSDF 1.2 — Initial Public Draft](https://csrc.nist.gov/pubs/sp/800/218/r1/ipd)

This is a read-only configuration and source inspection. It is not a penetration test, legal opinion, security certification or proof that inaccessible controls are disabled.

## 9.3 Exact-head validation and Browser Acceptance failure — 2026-12-20

The latest PR #446 validation was completed against head
`49ec388fdba15496883897cd6b1da37aa620dcd8`, base
`92029937f76d5ba0de4fcb0f8f997fccc880087c`. The pull-request workflow
checked out GitHub's synthetic merge commit
`ede01bdc7dd6b12fc787d3cc1c23b50344705328` (head merged with the recorded
base) for execution. The run records are associated with the exact PR head
above.

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Enterprise Compliance & Security Audit Gate #295 | [50590587821](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50590587821) | **success** |
| Klar Enterprise CI #2465 | [50590587812](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50590587812) | **failure** — Browser Acceptance |

Audit Gate #295 completed all listed steps successfully, including TypeScript,
unit tests, compliance/security checks, full-range Gitleaks, production-runtime
dependency audit (hard-fail High+), full supply-chain audit (advisory) and
production build. This success does not override the failed required CI.

Klar Enterprise CI #2465 completed its static gates, typecheck, Functions build,
test suite, build and production smoke steps successfully. Browser Acceptance
then reported **34 passed / 1 failed**. The failing test was:

- `phase2_work/tests/e2e/onboarding.spec.ts:17`
- Test: `identity, onboarding, music, age and consent — registered account
  persists music preferences and completes first run`
- Failed assertion at line 45: expected the accessible navigation landmark
  `getByRole('navigation', { name: 'Hauptnavigation' })` to become visible
  within 15 seconds after the onboarding submission; the locator was not found.
- The test comments state that navigation is exposed only after the
  server-confirmed profile update. The evidence therefore identifies a failed
  end-to-end onboarding completion/navigation expectation; it does not, by
  itself, establish whether the cause is application behavior, test setup,
  timing, or emulator state.

Diagnostic artifact:

- `browser-diagnostics-50590587812-1`, artifact ID `17350979088`
- SHA-256: `6ae7f34d1284e9ca07f75697596451718d0cde4ccad0a1e860390d1f43836b66`
- Retention expiry reported by GitHub: 2026-12-27 06:27:43 UTC.
- The artifact includes Playwright report/test-result diagnostics; treat it as
  potentially sensitive operational evidence and restrict distribution.

Required disposition:

1. Keep PR #446 Draft and do not merge. A failed required CI is a hard stop.
2. Do not retry merely to obtain a green result, waive the assertion, increase
   the timeout without diagnosis, or weaken the test.
3. In a separate owner-approved investigation, inspect the trace and
   `error-context.md` from the artifact, reproduce with synthetic/emulator
   data, and determine whether the failure is a real onboarding regression,
   test isolation/setup issue, or nondeterministic behavior.
4. If product behavior is defective, fix it in a narrowly scoped application
   PR with regression coverage. If the test harness is defective, correct the
   setup/assertion only after evidence demonstrates the test defect. Keep
   accessibility checks intact.
5. Rerun both required workflows on the resulting exact PR head. Preserve this
   failure in the audit history; do not overwrite it with a later pass.

No application code, test, workflow, dependency or lockfile was changed by
this documentation update. No reviewer was invited, no repository settings
were changed, and no production/cloud operation was performed. PR #446 remains
Draft and unmerged. `productionApproved=false`; production remains **NO-GO**.

## 9.4 Exact-head validation — 2026-12-20

Both required workflows completed successfully on the exact PR #446 head
`621cf32b96928e698ecbfadca51e9f67ed8dcd0a`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2466 | [50591302740](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50591302740) | **success** |
| Enterprise Compliance & Security Audit Gate #296 | [50591302783](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50591302783) | **success** |

Klar Enterprise CI completed all listed validation steps successfully,
including enterprise static gates, typecheck, Functions build, tests, build,
production smoke and Browser Acceptance. The Browser Acceptance step succeeded
on this documentation-PR head. Audit Gate #296 completed TypeScript, unit
tests, compliance/security checks, full-range Gitleaks, production-runtime
dependency audit (hard-fail High+), full supply-chain audit (advisory) and
production build successfully.

**Scope qualification:** these are successful checks for the documentation
branch head. They do not prove that the separate onboarding Browser Acceptance
failure recorded in section 9.3 has been fixed in application code. The earlier
failure on head `49ec388fdba15496883897cd6b1da37aa620dcd8` remains in the audit
history and its cause remains undetermined. A successful later run on a
different documentation head is not evidence of an application fix.

At the time of this update, PR #446 remained open and Draft, with base
`92029937f76d5ba0de4fcb0f8f997fccc880087c`. This documentation update creates
a new head, so both required workflows must be checked again against that
resulting exact SHA. No merge, reviewer invitation, repository setting change,
cloud operation or production mutation is authorized by these successful
checks. `productionApproved=false`; production remains **NO-GO**.

## 9.5 Final exact-head validation — 2026-12-20

The latest poll confirms that both required workflows completed successfully
on the same PR #446 head
`070f46dd18669a2914db9afb764c7dcf50893276`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2467 | [50592553323](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50592553323) | **success** |
| Enterprise Compliance & Security Audit Gate #297 | [50592553408](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50592553408) | **success** |

The CI `validate` job completed successfully, including enterprise static
gates, typecheck, Functions build, tests, build, production smoke and Browser
Acceptance. The browser-failure diagnostics upload step was skipped because
the browser step succeeded. The audit job completed TypeScript, unit tests,
compliance/security checks, full-range Gitleaks, production-runtime dependency
audit (hard-fail High+), full supply-chain audit (advisory), production build
and publication of the audit result to the PR.

This result supersedes the queued/in-progress observation for this exact SHA
in the PR description and earlier status notes. It does not erase the
historical Browser Acceptance failure documented in section 9.3, and it does
not prove that the separate onboarding issue was fixed in application code.
The cause of that earlier failure remains undetermined.

At this validation:

- PR #446 is open, Draft, unmerged and reported mergeable.
- Base `main` is `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head is `070f46dd18669a2914db9afb764c7dcf50893276`.
- Compare reports 20 commits ahead and 0 behind.
- Exactly four documentation paths are changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit evidence are green, but this is not
independent security review, owner approval, or production authorization.
Keep PR #446 Draft pending explicit owner decision on merge and reviewer
process. Do not invite a reviewer or change repository settings as part of
this documentation update. `productionApproved=false`; production remains
**NO-GO**. No P0 or Go-Live gate is closed.

## 9.6 Final exact-head validation — 2026-12-20

A fresh poll of the pull-request workflow runs confirms that both required
workflows completed successfully on the same PR #446 head
`125a52ce57a85a8c6e1b5cd00c7380e0901264ac`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2468 | [50594856199](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50594856199) | **success** |
| Enterprise Compliance & Security Audit Gate #298 | [50594856205](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50594856205) | **success** |

Klar Enterprise CI's `validate` job completed successfully, including
enterprise static gates, typecheck, Functions build, tests, production build,
production smoke and Browser Acceptance. The browser-failure diagnostics
upload was skipped because Browser Acceptance succeeded.

Audit Gate #298 completed successfully, including frozen-lockfile dependency
installation, TypeScript, unit tests, compliance/security checks, full-range
Gitleaks regression and scan, production-runtime dependency audit (hard-fail
High+), full supply-chain dependency audit (advisory), production build and
publication of the audit result to the PR.

**Historical-failure qualification:** the Browser Acceptance failure recorded
in section 9.3 remains part of the audit history. The successful run on this
later documentation-only head does not establish the root cause of that
earlier onboarding failure or prove an application-code fix. No failure was
waived, retried solely to obtain a green result, or removed from the record.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `125a52ce57a85a8c6e1b5cd00c7380e0901264ac`.
- Compare reported 21 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** both required workflow signals are green on this exact head.
This is CI/audit evidence only; it is not independent security review,
owner approval, licensing/legal approval, or production authorization.
Keep PR #446 Draft pending explicit owner decision. Do not invite reviewers,
change repository settings, or merge based solely on CI. No cloud or
production operation was performed. `productionApproved=false`; production
remains **NO-GO**. No P0 or Go-Live gate is closed.

This subsection records the completed validation for the prior head. The
documentation commit that adds this evidence creates a new head; both required
workflows must therefore be checked again against that resulting exact SHA.

## 9.7 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same
PR #446 head `5983edc597bed5cd760cdb3d958204788af98fb1`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2469 | [50597007421](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50597007421) | **success** |
| Enterprise Compliance & Security Audit Gate #299 | [50597007386](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50597007386) | **success** |

The Klar Enterprise CI `validate` job completed successfully. Its recorded
steps include scope and policy regressions, frozen-lockfile dependency
installation, enterprise static gates, typecheck, Functions build, tests,
application build, production smoke and Browser Acceptance. Browser
Acceptance succeeded; the browser-failure diagnostics upload was skipped
because there was no browser failure.

The Enterprise Compliance & Security Audit job completed successfully.
Recorded successful steps include frozen-lockfile installation, TypeScript,
unit tests, compliance/security checks, full-range Gitleaks regression and
scan, production-runtime dependency audit (hard-fail High+), full supply-chain
dependency audit (advisory), production build and publication of audit results
to the PR.

This evidence applies only to the exact SHA above. The earlier Browser
Acceptance failure remains preserved in section 9.3; this later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `5983edc597bed5cd760cdb3d958204788af98fb1`.
- Compare reported 22 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 9.8 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same
PR #446 head `8f621f2ff77696b66f1518f1df6695dcc27e37c2`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2470 | [50598675301](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50598675301) | **success** |
| Enterprise Compliance & Security Audit Gate #300 | [50598675324](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50598675324) | **success** |

Klar Enterprise CI's `validate` job completed successfully. The recorded
Browser Acceptance step also completed successfully; the full workflow
conclusion is success.

The Enterprise Compliance & Security Audit job completed successfully.
The recorded Gitleaks scan, production-runtime dependency audit
(hard-fail High+), and full supply-chain dependency audit (advisory) all
completed successfully, alongside the other audit-job steps.

This evidence applies only to the exact SHA above. The historical Browser
Acceptance failure remains preserved in section 9.3; a later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `8f621f2ff77696b66f1518f1df6695dcc27e37c2`.
- Compare reported 23 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 9.9 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same
PR #446 head `bfeaead4d608c87e2cbc357134fd792b3e2b854d`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2471 | [50600742009](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50600742009) | **success** |
| Enterprise Compliance & Security Audit Gate #301 | [50600741999](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50600741999) | **success** |

The Klar Enterprise CI `validate` job completed successfully, including
scope/policy regressions, frozen-lockfile dependency installation, enterprise
static gates, typecheck, Functions build, tests, application build, production
smoke and Browser Acceptance. Browser Acceptance succeeded; diagnostic upload
was skipped because no browser failure occurred.

The Enterprise Compliance & Security Audit job completed successfully,
including frozen-lockfile installation, TypeScript, unit tests,
compliance/security checks, full-range Gitleaks regression and scan,
production-runtime dependency audit (hard-fail High+), full supply-chain
dependency audit (advisory), production build and publication of the audit
result to the PR.

This evidence applies only to the exact SHA above. The earlier Browser
Acceptance failure remains preserved in section 9.3; this later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `bfeaead4d608c87e2cbc357134fd792b3e2b854d`.
- Compare reported 24 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 9.10 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same
PR #446 head `b9ffda189c779018fbdb8c016f270d15d53f0f68`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2472 | [50602169070](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50602169070) | **success** |
| Enterprise Compliance & Security Audit Gate #302 | [50602169154](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50602169154) | **success** |

Klar Enterprise CI's `validate` job completed successfully, including
scope and policy regressions, dependency-lock preflight, dependency
installation, enterprise static gates, typecheck, Functions build, tests,
application build, production smoke and Browser Acceptance. Browser
Acceptance succeeded; browser-failure diagnostics upload was skipped because
no browser failure occurred.

The Enterprise Compliance & Security Audit job completed successfully,
including frozen-lockfile dependency installation, TypeScript, unit tests,
compliance/security checks, full-range Gitleaks regression and scan,
production-runtime dependency audit (hard-fail High+), full supply-chain
dependency audit (advisory), production build and publication of the audit
result to the PR.

This evidence applies only to the exact SHA above. The earlier Browser
Acceptance failure remains preserved in section 9.3; this later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `b9ffda189c779018fbdb8c016f270d15d53f0f68`.
- Compare reported 25 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 9.11 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same PR #446
head `905097e528e7a5f6ff94f2ef0abf7ef299a5935f`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2473 | [50603574264](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50603574264) | **success** |
| Enterprise Compliance & Security Audit Gate #303 | [50603574316](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50603574316) | **success** |

The Klar Enterprise CI `validate` job completed successfully. Its recorded
steps include scope and policy regressions, adoption-evidence consistency,
timeout/runtime/release policy preflights, Codespaces and production-audit
evidence regressions, offline queue and chat-retry regressions, dependency
lock preflight, dependency installation, enterprise static gates, typecheck,
Functions build, tests, application build, production smoke and Browser
Acceptance. Browser Acceptance succeeded; diagnostic upload was skipped
because no browser failure occurred.

The Enterprise Compliance & Security Audit job completed successfully,
including frozen-lockfile dependency installation, TypeScript, unit tests,
compliance/security checks, full-range Gitleaks regression, Gitleaks scan and
SARIF upload, production-runtime dependency audit (hard-fail High+),
full supply-chain dependency audit (advisory), production build and publication
of audit results to the PR.

This evidence applies only to the exact SHA above. The earlier Browser
Acceptance failure remains preserved in section 9.3; this later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `905097e528e7a5f6ff94f2ef0abf7ef299a5935f`.
- Compare reported 26 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 9.12 Final exact-head validation — 2026-12-20

Both required pull-request workflows completed successfully on the same PR #446
head `30926822e83129a081f473650af8ba54755f7b22`:

| Required workflow | Run | Exact-head result |
| --- | ---: | --- |
| Klar Enterprise CI #2474 | [50604631631](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50604631631) | **success** |
| Enterprise Compliance & Security Audit Gate #304 | [50604631619](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50604631619) | **success** |

The Klar Enterprise CI `validate` job completed successfully. Recorded
successful steps include scope and policy regressions, adoption-evidence
consistency, timeout/runtime/release policy preflights, Codespaces and
production-audit evidence regressions, offline queue and chat-retry
idempotency regressions, dependency-lock preflight, dependency installation,
enterprise static gates, typecheck, Functions build, tests, application build,
production smoke and Browser Acceptance. Browser Acceptance succeeded;
failure-diagnostics upload was skipped because no browser failure occurred.

The Enterprise Compliance & Security Audit job completed successfully,
including frozen-lockfile dependency installation, TypeScript, unit tests,
compliance/security checks, full-range Gitleaks regression, pinned Gitleaks
installation and scan, SARIF upload, production-runtime dependency audit
(hard-fail High+), full supply-chain dependency audit (advisory), production
build and publication of audit results to the PR.

This evidence applies only to the exact SHA above. The earlier Browser
Acceptance failure remains preserved in section 9.3; this later successful
documentation-only run does not establish that failure's root cause or prove
an application-code fix. No failure was waived or suppressed.

At this validation:

- PR #446 was open, Draft, unmerged and reported mergeable.
- Base `main` was `92029937f76d5ba0de4fcb0f8f997fccc880087c`.
- Head was `30926822e83129a081f473650af8ba54755f7b22`.
- Compare reported 27 commits ahead and 0 behind.
- Exactly four documentation paths were changed:
  `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md` and
  `docs/GITHUB_SECURITY_POSTURE_2026-12-19.md`.

**Decision:** exact-head CI and audit signals are green. They do not constitute
independent security review, owner approval, legal/licensing approval or
production authorization. Keep PR #446 Draft pending explicit owner decision.
Do not invite reviewers, change repository settings or merge based solely on
CI. No cloud or production operation was performed.
`productionApproved=false`; production remains **NO-GO**. No P0 or Go-Live
gate is closed.

The documentation commit recording this validation creates a new PR head.
Both required workflows must be checked again against that resulting exact
SHA; the successful runs above are not substitutes for validation of the
new head.

## 10. Follow-up read-only control verification — 2026-12-20

### Scope and evidence boundary

A follow-up read-only check was performed against the public GitHub repository
and the active repository ruleset. No repository setting, rule, permission,
collaborator, secret, workflow, branch or cloud resource was changed.

The repository metadata endpoint reconfirmed:

- visibility is public and `allow_forking=true`;
- `license=null` (no GitHub license metadata);
- default branch is `main`;
- repository ID is `1407030335`.

The `main` branch endpoint returned head
`92029937f76d5ba0de4fcb0f8f997fccc880087c` and
`protected=true`. Its nested legacy branch-protection object reported
`enabled=false` and required-status enforcement off. This must not be
misread as absence of branch controls: the independently readable repository
ruleset below is active and is the observed enforcement mechanism. The
dedicated legacy branch-protection endpoint returned HTTP 403
(`Resource not accessible by integration`), so no further legacy protection
details were available.

### Active ruleset — directly re-read

Repository ruleset `25756841` (`main – CI und PR-Pflicht`) was fetched
directly and remains `active`. Its include patterns are
`refs/heads/main` and `refs/heads/release/*`. It enforces:

- deletion and non-fast-forward restrictions;
- strict required status check `validate`;
- pull-request review policy with
  `required_approving_review_count=0`,
  `require_code_owner_review=false`,
  `required_review_thread_resolution=false`,
  `required_reviewers=[]`,
  `require_last_push_approval=false`,
  `dismiss_stale_reviews_on_push=false`;
- no bypass actors; `current_user_can_bypass=never` for the connected
  identity.

**Confirmed governance gap remains:** the ruleset does not require an
approving review, CODEOWNERS approval or review-thread resolution. The
presence of a pull-request rule is not evidence of a mandatory independent
review. The empty bypass list and `never` response are positive evidence for
the connected identity only; do not generalize this into an audit of every
possible administrative or organization-level path.

### Settings endpoints unavailable through this read-only integration

The following read attempts were rejected by the connector's endpoint
allowlist (HTTP 400, not a GitHub setting value):

- repository Actions permissions and workflow permissions;
- repository Environments;
- vulnerability alerts and automated security fixes;
- Code Scanning default setup;
- Secret Scanning alert inventory;
- Dependabot alert inventory.

The legacy branch-protection detail endpoint returned HTTP 403 as noted
above. These outcomes mean **not inspectable through this integration**;
they do not mean disabled, empty, or insecure. The previous unverified status
for collaborator/team inventory, Apps, deploy keys, fine-grained PATs,
Actions policies/default token permissions, fork-PR approval policy,
security-alert queues, Push Protection/bypass history, Dependency Graph,
Dependabot settings, Code Scanning and production Environment protections
therefore remains unchanged.

### Owner-side evidence required before any governance closure

1. Capture a dated, redacted owner-side review of collaborators, teams,
   installed Apps, deploy keys and fine-grained PATs; remove stale access only
   through a separately approved change.
2. Review repository and inherited organization/enterprise Actions policies,
   default token permissions, allowed actions, required workflows, fork-PR
   approval policy and ability to create/approve PRs.
3. Inspect Secret Scanning and Push Protection status, bypass history and
   alert triage; inspect Dependency Graph, Dependabot alerts/security updates,
   Code Scanning/CodeQL and private vulnerability reporting.
4. Inspect the `production` Environment's required reviewers, deployment
   ref restrictions, protection rules, variables/secrets metadata and
   deployment history. Verify cloud OIDC trust independently only under a
   separately authorized cloud/IAM read-only scope.
5. Decide whether to require at least one approval, CODEOWNERS review and
   review-thread resolution. For a solo-operated project, obtain qualified
   external review for security-sensitive changes where feasible; do not
   fabricate independence or count the owner's own approval as independent.
   Record any exception with exact SHA, compensating evidence and accepted
   residual risk.

### Open governance and CI follow-up

- [Issue #450 — ESLint and `docs:lint` enforcement](https://github.com/Veselin-Takev/Klar-Dating/issues/450): separate typecheck from real ESLint and enforce ESLint and Markdownlint in `validate`.
- [Issue #451 — `workflow_run` audit publisher](https://github.com/Veselin-Takev/Klar-Dating/issues/451): move PR audit-comment publication behind a `main`-controlled publisher that consumes only verified artifacts.

No setting changes are authorized by this audit. Do not treat this list as
permission to make them. PR #446 remains a documentation-only Draft until
explicit owner decision. `productionApproved=false`; production remains
**NO-GO**. All P0 and Go-Live gates remain OPEN.
