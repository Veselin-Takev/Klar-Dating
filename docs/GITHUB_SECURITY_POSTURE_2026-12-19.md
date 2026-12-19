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
|---|---|---|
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
- Actions general settings and default token permissions;
- Fork pull-request workflow restrictions;
- Secret-scanning alert inventory, enabled custom patterns and historical alert disposition. GitHub documents that secret scanning runs automatically for public repositories; this audit could not inspect the repository's alert queue or coverage details.
- Push Protection status and bypass history;
- Dependency graph, Dependabot alerts/security updates and dependency review;
- Code Scanning / CodeQL configuration;
- GitHub Environment `production` required reviewers, deployment branch restrictions, variables and secrets;
- Detailed legacy branch protection.

Do not infer a secure state from unavailable endpoints. An owner-side Settings review is required.

## 6. Prioritized remediation plan

| Priority | Action | Required evidence | Status |
|---|---|---|---|
| P0 | Review collaborators, teams, Apps, deploy keys and tokens | Dated access inventory | Open / unverified |
| P0 | Inspect Actions default token permissions and allowed actions | Settings evidence | Open / unverified |
| P0 | Verify Secret Scanning and Push Protection | Security settings + alert review | Open / unverified |
| P0 | Scan current tree and Git history for secrets | Redacted scan report; rotate any exposed credentials | Open / unverified |
| P0 | Verify production Environment protection and release gate variables | Environment settings evidence | Open / unverified |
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
|---|---|---|---|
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
  job that needs them.
- Avoid privileged `pull_request_target` and `workflow_run` triggers unless
  specifically justified. Never execute untrusted fork code with privileged
  credentials.
- Continue full-SHA pinning until a tested workflow dependency-lockfile process
  is adopted. Do not downgrade to mutable tags.
- Confirm release Environment approval and deployment ref restrictions before
  any production release. This audit did not change or trigger release settings.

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

## 10. References

- GitHub, [Best practices for repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/best-practices-for-repositories)
- GitHub, [Protecting against security threats](https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats)
- GitHub, [Managing security and analysis settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-security-and-analysis-settings-for-your-repository)
- GitHub, [Secret scanning](https://docs.github.com/en/code-security/concepts/secret-security/secret-scanning)
- GitHub, [Push protection](https://docs.github.com/en/code-security/concepts/secret-security/push-protection)
- GitHub, [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- GitHub, [Workflow dependency lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)
- GitHub, [Locking action dependencies in a repository's workflows](https://docs.github.com/en/actions/how-tos/secure-your-work/lock-workflow-dependencies)
- NIST, [SP 800-218 SSDF 1.1 — final](https://csrc.nist.gov/pubs/sp/800/218/final)
- NIST, [SP 800-218 Rev. 1 / SSDF 1.2 — Initial Public Draft](https://csrc.nist.gov/pubs/sp/800/218/r1/ipd)

This is a read-only configuration and source inspection. It is not a penetration test, legal opinion, security certification or proof that inaccessible controls are disabled.
