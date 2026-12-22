# Klar External Reviewer & Project Protection Policy

**Version:** 1.1  
**Owner:** Repository owner  
**Last reviewed:** 2026-12-20  
**Status:** Policy baseline; implementation evidence is tracked separately  
**Release authority:** Repository owner only  
**Production state:** `productionApproved=false`; production remains **NO-GO**

## 1. Purpose and scope

This policy defines the minimum controls for independent reviewers, contractors and contributors who inspect or work on Klar. It protects source integrity, intellectual property, credentials, infrastructure, personal data and release authority.

It applies to the GitHub repository, development worktrees, CI/CD, Firebase/Google Cloud resources, deployment systems, issue trackers, review artifacts and any information shared outside the project.

This document does not grant access, approve a release, close an issue or authorize a production operation.

## 2. Current repository facts — observed 2026-12-19

The following facts were observed through the GitHub repository API and must not be interpreted as a complete security audit:

| Control / fact | Observed state | Interpretation |
| --- | --- | --- |
| Repository visibility | Public | Published source can be viewed and cloned without reviewer invitation. |
| Forking | Allowed | A reviewer does not need write access to create an independent fork. |
| Repository license metadata | No license detected | Public visibility alone does not grant an open-source license. Obtain legal advice before assuming reuse rights or accepting third-party code. |
| Default branch | `main` | Exact review commits must be recorded. |
| Current main at review | `92029937f76d5ba0de4fcb0f8f997fccc880087c` | Historical snapshot; re-fetch before every review. |
| Active ruleset | `main – CI und PR-Pflicht` | Active for `main` and `release/*`. |
| Required status check | `validate`, strict policy | A required check is configured in the observed ruleset. |
| Required approving reviews | 0 | The observed ruleset does not require an independent PR approval. |
| CODEOWNERS review | Not required by this ruleset | CODEOWNERS ownership is not equivalent to independent security approval. |
| Review-thread resolution | Not required by this ruleset | Treat unresolved material findings as a manual release blocker. |
| Bypass actors | None listed; current user cannot bypass | Preserve this state; re-check after permission changes. |
| Branch-protection detail endpoint | API returned 403 | Detailed branch-protection configuration was not independently verified. |
| Secret scanning / push protection | Not verified in this review | Do not claim enabled until Settings evidence is captured. |
| Collaborators, installed Apps and Actions secrets | Not verified in this review | Require a separate owner-side settings audit. |

The repository is public. Read-only permissions prevent writes through the granted GitHub role; they do not prevent viewing, downloading, copying or forking public content. If any component must remain confidential, it must not be committed to this public repository. Changing visibility later cannot retract existing clones, forks, caches or copies.

## 3. Access model — default deny

### Level 0: Independent reviewer (default)

Permitted:

- Read the public repository and the explicitly identified commit.
- Review code, tests, architecture and documentation within the agreed scope.
- Return findings with evidence and remediation recommendations.
- Reproduce issues only in an isolated, synthetic-data environment.

Not permitted:

- Write access to the original repository or its branches.
- Direct commits, merges, releases or deployments.
- Access to owner workstations, local worktrees, password managers or recovery material.
- Access to production or staging credentials, cloud consoles, Firebase, Google Cloud, IAM, Firestore, Storage, buckets, schedulers or real user data.
- Access to private project materials beyond the expressly agreed review package.
- Publishing vulnerabilities, screenshots, logs or non-public information without written authorization.

For a public repository, no invitation is required for read-only source review. Do not add a reviewer as a collaborator merely to enable review.

### Level 1: Contributor

Requires separate written approval and a defined task:

- Work in the contributor's own fork or a dedicated branch.
- Submit changes only through a pull request.
- No direct push to `main` or release branches.
- No repository administration, Actions secrets, deployment or cloud permissions.
- No self-approval of the contributor's own changes.
- Owner reviews and explicitly accepts every change.

### Level 2: Trusted technical partner

Requires a separate risk assessment and written agreement. Grant only named, time-limited, purpose-bound permissions. Use individual accounts, MFA, auditability and an expiry/revocation date. Production access is not a default entitlement and is outside this policy's approval.

## 4. Identity, confidentiality and intellectual property

Before any non-public information or paid/extended engagement is shared:

- Verify identity and relevant professional references through an independent channel.
- Agree the exact review purpose, scope, deliverables, dates and permitted recipients.
- Execute suitable confidentiality terms before sharing non-public information.
- Define ownership and licensing of newly created code, documentation, designs, tests and other deliverables.
- Identify pre-existing materials, third-party components, open-source obligations and AI-assisted contributions.
- Define permitted reuse, publication, attribution, warranties, liability and deletion/return of confidential materials.
- Obtain legal advice for IP assignment, licensing and GDPR/processor terms where applicable.

An NDA does not automatically transfer copyright or all exploitation rights. Repository visibility does not itself grant a license. The repository currently has no detected license metadata; clarify the project's licensing position before accepting external contributions or promising reuse rights.

## 5. Secrets, accounts and infrastructure

Never provide a reviewer with:

- `.env*` files containing real values, API keys, passwords, tokens or signing keys.
- Firebase service-account JSON, Google Cloud credentials or IAM access.
- SSH, GPG, code-signing or recovery private keys and recovery codes.
- Database credentials, session secrets, production URLs containing bearer tokens or signed download URLs.
- GitHub Actions secrets or access to privileged workflows.
- Real user records, messages, profile photos, identity/KYC documents or production logs.

Use a secret manager for runtime credentials. Keep workflow token permissions read-only by default and grant job-level permissions only when required. Audit third-party Actions, pin Actions to verified full commit SHAs unless a trusted dependency lockfile provides stronger integrity, and do not expose secrets to untrusted fork code. Avoid privileged `pull_request_target` workflows that check out or execute untrusted pull-request content.

If a secret may have been exposed, treat it as compromised: revoke or rotate it promptly, assess access logs and downstream use, then address repository history and retained clones. Deleting the visible file or adding a replacement commit is not sufficient.

## 6. Source, CI/CD and supply-chain integrity

For every proposed change:

- Use one coherent, reviewable pull request.
- Record base SHA, head SHA, tree/parent evidence and exact CI run head SHA.
- Require the relevant CI and security checks to pass on the final head.
- Review dependency changes and lockfile diffs; reject unexplained lockfile-only or dependency drift.
- Inspect workflow changes, permissions, third-party Actions and artifact provenance.
- Preserve pinned toolchains and existing security tests.
- Do not use a prior commit's green checks as evidence for a new commit.
- Keep Draft until scope, tests and evidence are complete.
- Resolve every material review thread with a documented disposition.
- Never enable auto-merge for this governance process.

The current observed ruleset requires `validate` but has zero required approving reviews and does not require CODEOWNERS review or conversation resolution. Those are confirmed governance gaps, not assumed protections. See the dated read-only audit in Section 12. Any change to rulesets or repository security settings requires a separate owner-approved task; this documentation PR does not change settings.

## 7. Data protection and GDPR

- Use synthetic data for external review and demonstrations.
- Do not share production personal data, direct identifiers, private messages, profile images or KYC material.
- Treat pseudonymized data as personal data where re-identification remains possible.
- Minimize data to the exact review purpose and define retention/deletion for review artifacts.
- Do not ask a reviewer to access or process personal data unless a separate lawful, documented arrangement has been assessed.
- Do not change Art. 17 deletion, retention, legal-hold or consent behavior as part of an independent review without a separate approved change plan and evidence.

## 8. Review scope and required deliverable

The initial independent review should cover, where present in the selected code version:

1. Authentication, session lifecycle and account recovery.
2. Server-side authorization, ownership checks and tenant isolation.
3. Firebase/Firestore/Storage Rules and server/client trust boundaries.
4. Profile media access, revocation and cache/privacy headers.
5. GDPR Art. 17 deletion, retention and consent-related flows.
6. API input validation, abuse controls and rate limiting.
7. Frontend security, accessibility and privacy.
8. Dependencies, build pipeline, GitHub Actions and supply-chain risks.
9. Regression coverage, negative tests and failure behavior.
10. Release blockers, operational assumptions and architecture risks.

Each finding must include:

- Unique ID and severity (Critical / High / Medium / Low / Informational).
- Exact reviewed commit SHA and affected file/line or component.
- Evidence and reproducible steps, using synthetic data.
- Impact, exploit preconditions and confidence.
- Recommended remediation and regression test.
- Whether the finding blocks a release.

The reviewer should initially deliver findings only. Implementation is a separate task and PR.

### 8.1 Initial code-review assignment — Firebase authentication middleware

The initial code-only review target is the merged application change in
[PR #445](https://github.com/Veselin-Takev/Klar-Dating/pull/445), not this
documentation PR #446.

- **Review target:** `main@92029937f76d5ba0de4fcb0f8f997fccc880087c`
  (merge commit for PR #445; current main snapshot observed 2026-12-20).
- **PR head before merge:** `0ce8074366d51cb4a67227b87f2f8622464a4127`.
- **Base before change:** `16e27c4e6bc1ae09cc6fda2e3af4e085c9572ba5`.
- **Diff:** exactly seven files; see the PR Files view. No dependency or
  lockfile change was included.
- **Scope:** extraction and hardening of Firebase `requireAuth` middleware,
  its global API-boundary wiring, auth-boundary regression scripts and focused
  runtime tests.

Ask the reviewer to inspect the code and logic diff only; documentation and
general prose can be skipped. Prioritize:

1. Firebase ID-token verification, revocation and disabled-user handling.
2. Classification of invalid-token errors (401) versus Auth service/configuration
   failures (503), including whether all relevant SDK error classes are handled
   safely and consistently.
3. Account-deletion hold behavior (409) and fail-closed behavior when the
   account status cannot be read (503).
4. UID binding between the verified Firebase token and validated session before
   assigning `req.user` / `req.session` or calling `next()`.
5. Global `/api` authentication boundary, public endpoint exemptions and
   middleware/router ordering.
6. Safe logging, information disclosure, error handling and negative-path tests.
7. Any authorization, tenant-isolation, race-condition or bypass implications
   introduced by the extraction.

**Deliverable:** findings only, each tied to the exact reviewed SHA and
file/line, with severity, impact, reproducible synthetic-data evidence,
confidence, remediation and a regression-test recommendation. Do not push,
commit, open a PR, modify settings, access infrastructure or use real data.
Any implementation is a separate owner-approved task and PR.

The exact-head GitHub checks recorded for the merged PR #445 head were
Klar Enterprise CI #2429 and Enterprise Compliance & Security Audit Gate #259;
both reported success. These checks are supporting evidence, not a substitute
for independent code review or production approval.

## 9. Release and change authority

Only the project owner may approve merges, staging promotion, production release, changes to access policy or changes to cloud permissions. Independent review is evidence, not release authorization.

The following project invariants remain in force:

- `productionApproved=false`; production **NO-GO**.
- Existing P0 and Go-Live issues remain OPEN unless explicitly changed by the owner with evidence.
- No live Cloud, IAM, Firebase, Firestore, Storage, TTL, bucket, scheduler, token-rotation or deployment mutation is authorized by this policy.
- No production data is to be used for external review.
- No automatic merge or external production access.

## 10. Incident handling and offboarding

On suspected unauthorized access, secret exposure, malicious contribution or data disclosure:

1. Stop the affected collaboration and prevent further access.
2. Revoke affected credentials and permissions; rotate exposed secrets.
3. Preserve relevant audit evidence and identify affected commits, accounts and systems.
4. Assess technical, contractual and personal-data impact.
5. Notify affected stakeholders and authorities where legally required.
6. Record remediation, residual risk and lessons learned.

At review completion:

- Revoke any temporary access and review connected Apps/tokens.
- Confirm return/deletion of non-public materials where contractually required.
- Archive the exact review SHA, findings, decisions and remediation PR references.
- Record unresolved findings as explicit release blockers.

## 11. Owner-side implementation checklist

| Priority | Control | Evidence required | State |
| --- | --- | --- | --- |
| P0 | Confirm repository visibility and decide public/private boundary | Owner decision; inventory of information that must not be public | Public repository confirmed; decision pending |
| P0 | Review collaborators, teams, Apps, deploy keys and tokens | Settings export/screenshots or audit record | Not verified |
| P0 | Review GitHub Actions default and per-workflow permissions | Workflow/settings evidence | Not verified |
| P0 | Verify Secret Scanning and Push Protection | GitHub Security settings and alert review | Not verified |
| P0 | Review historical secret exposure | Secret scan across current tree and history; remediate any exposure | Not verified |
| P0 | Confirm no production/staging access for reviewer | Permission inventory | No access granted by this policy |
| P1 | Close branch ruleset gaps (approval, thread resolution, bypass) | Reviewed proposed ruleset and post-change evidence | Not implemented |
| P1 | Review dependency alerts and PR dependency review | Alert inventory and configured gate evidence | Not verified |
| P1 | Review Actions supply-chain controls | Full-SHA pinning / trusted lockfile, minimal token permissions, workflow audit | Partial policy; runtime configuration not fully audited |
| P1 | Clarify repository license and contributor IP terms | Legal/licensing decision | No license metadata detected |
| P1 | Establish reviewer agreement and findings template | Signed agreement and review plan | Template policy only |
| P2 | Periodic access and security review | Dated review record | Not scheduled |

Do not mark a control complete based only on this policy. Attach evidence and the date of verification.

## 12. Repository control audit — 2026-12-19

This section records a read-only inspection of the public GitHub repository at
`main@92029937f76d5ba0de4fcb0f8f997fccc880087c`. It is an API-visible snapshot,
not a penetration test, full account audit, or certification. See
`docs/GITHUB_SECURITY_POSTURE_2026-12-19.md` for evidence, limitations and actions.

### Confirmed controls

- Repository visibility is public and forking is enabled. No license metadata was
  returned by the repository API. Public visibility is not an open-source license.
- Active ruleset `main – CI und PR-Pflicht` applies to `main` and
  `release/*`, prevents deletion and non-fast-forward updates, and requires the
  strict `validate` status check.
- The ruleset currently requires **zero** approving reviews, does not require
  CODEOWNERS approval and does not require review-thread resolution. No bypass
  actors are listed; the connected identity cannot bypass the ruleset.
- Root `CODEOWNERS` assigns technical ownership to the repository owner,
  including `.github/`, critical application paths and security-sensitive files.
  This is owner accountability, not independent review.
- The normal CI workflow declares `contents: read`, checks out with
  `persist-credentials: false`, and the inspected workflow action references
  use full commit SHAs.
- The Enterprise Compliance & Security workflow declares `contents: read`
  at workflow level and `pull-requests: write` for its audit job to publish
  truthful PR results. This write permission is a narrowly scoped exception
  that must remain limited to the audit job.
- The release workflow is tag-triggered, targets a GitHub Environment named
  `production`, and requests job-level `packages: write`, `id-token: write`,
  `attestations: write` and `artifact-metadata: write`. It publishes a
  container image and release evidence. Environment protection, variables,
  secrets and deployment restrictions were not accessible to this audit.
- Dependabot configuration covers GitHub Actions, Bun, npm Functions and Docker
  on a weekly schedule.

### Confirmed gaps and limitations

- The ruleset has no independent approval requirement and no required review
  conversation resolution. This is a confirmed configuration gap.
- The branch-protection detail endpoint returned HTTP 403. The branch response
  reports a legacy protection object with enforcement disabled; the active
  ruleset is the observed effective protection mechanism. Do not infer more.
- Repository Actions permission endpoints, collaborator inventory, deploy-key
  inventory and security-and-analysis settings were not accessible through the
  available read-only integration. Secret Scanning, Push Protection, dependency
  graph, Dependabot alerts, Code Scanning, Actions fork policy and Environment
  reviewers therefore remain **unverified**.
- A root `CODEOWNERS` file exists. It contains only the owner as code owner;
  no independent reviewer or security specialist is configured.
- The repository API returned `license: null`. A separate licensing decision
  is required before accepting external contributions or asserting reuse rights.
- The PR audit workflow uses `pull-requests: write` to post its audit comment.
  Preserve job-level least privilege and verify fork behavior and workflow
  trust boundaries before expanding its permissions.
- The release workflow can publish a GHCR container on a version-tag push after
  its approval gate. Production Environment protections and the approval
  variable are not verified here. No tag, release, deployment or cloud mutation
  was performed by this audit.

### Required owner actions

1. Inspect GitHub **Settings → Collaborators and teams**, Apps, deploy keys,
   fine-grained tokens and access grants; remove unknown or unnecessary access.
2. Inspect **Settings → Actions → General**. Set the default
   `GITHUB_TOKEN` permission to read-only, restrict allowed actions, and
   prevent workflows from approving PRs or creating PRs unless a documented
   workflow requires it.
3. Inspect **Settings → Code security and analysis**. Verify dependency graph,
   Dependabot alerts/security updates, secret scanning and push protection;
   enable eligible protections after checking availability and alert handling.
4. Review the secret-scanning alert queue and scan current and historical Git
   content. Any exposed credential must be revoked/rotated; deleting a file is
   not remediation.
5. Review **Settings → Environments → production**. Confirm required reviewers,
   deployment branch/tag restrictions, environment secrets and variables.
   Do not change or trigger production settings under this documentation task.
6. Propose a separate, owner-approved ruleset change requiring at least one
   independent approval for changes where an independent reviewer is available,
   required conversation resolution, and CODEOWNERS review for sensitive paths.
   If no independent reviewer is available, retain the explicit manual
   owner-controlled exception and do not pretend CODEOWNERS is independent.
7. Decide repository licensing and contribution IP terms before accepting
   external code.

No settings were changed during this audit. These actions remain open until
verified by dated evidence. A public repository reviewer does not need write
access for the initial findings-only review.

## 14. Current best-practice alignment — 2026-12-19

This policy is aligned to the currently published GitHub repository and Actions
security guidance and NIST SSDF. It is a practical control baseline, not a claim
of certification or compliance.

### Public-repository security baseline

For this public repository, the owner should verify and enable, where available:

- Dependency graph and Dependabot alerts;
- Dependabot security updates, with a defined triage and merge SLA;
- Secret Scanning and Push Protection;
- Code Scanning / CodeQL, including workflow security analysis;
- Private vulnerability reporting, so researchers can disclose findings without
  publishing exploit details in public issues.

GitHub documents that Secret Scanning runs automatically for public repositories;
verify alert coverage, supported/custom patterns and the alert queue rather than
assuming operational triage is complete. Push Protection and the other listed
settings still require an explicit settings check. A control is not considered
operationally effective until its setting and evidence have been checked. Alert
generation alone is insufficient: assign an owner, severity, due date, remediation
PR and closure evidence.

### GitHub Actions and release integrity

- Keep workflow permissions minimal at workflow and job level; prefer read-only
  `GITHUB_TOKEN` by default and grant write scopes only to the job that needs them.
- Keep third-party Actions pinned to verified full-length commit SHAs. GitHub now
  documents workflow dependency lockfiles as a stronger option where supported;
  evaluate that capability separately before adoption. Do not replace verified
  SHA pins with mutable tags.
- Avoid privileged triggers such as `pull_request_target` and `workflow_run`
  unless there is a specific, reviewed need. Never combine privileged context
  with checkout or execution of untrusted fork code.
- Protect production Environment secrets with required reviewers and deployment
  ref restrictions. Verify that only intended tags/branches can publish.
- Preserve artifact provenance: immutable build inputs, SBOM, build attestations,
  exact source SHA, and evidence linking the published artifact to the validated
  source revision. Verify attestation identity and provenance rather than
  treating the mere existence of an attestation as proof of trustworthiness.

### Independent review and solo-operator exception

The ideal merge gate includes an independent approval and resolution of all
review conversations. A solo operator may not have an independent approver
available for every change. Do not create a fictitious approval or add an
unqualified account merely to satisfy a numeric gate. For security-sensitive
changes, obtain a qualified external review before merge where feasible. If that
is not feasible, document the exception, the exact SHA, compensating automated
checks, residual risk and owner acceptance. Keep production approval separate.

### NIST status

NIST SP 800-218 SSDF 1.1 remains the final published baseline identified in this
review. NIST SP 800-218 Rev. 1 / SSDF 1.2 was published as an Initial Public
Draft on 2025-12-17; it is not a final standard. Track it as draft guidance and
do not represent Klar as certified or compliant with a draft publication.

## 15. References

- GitHub, [Quickstart for securing your repository](https://docs.github.com/en/code-security/getting-started/quickstart-for-securing-your-repository)
- GitHub, [Protecting against security threats](https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats)
- GitHub, [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
- GitHub, [About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- GitHub, [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- GitHub, [Best practices for repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/best-practices-for-repositories)
- GitHub, [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- GitHub, [Protecting against security threats](https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats)
- NIST, [SP 800-218 SSDF 1.1 — final](https://csrc.nist.gov/pubs/sp/800/218/final)
- NIST, [SP 800-218 Rev. 1 / SSDF 1.2 — Initial Public Draft](https://csrc.nist.gov/pubs/sp/800/218/r1/ipd)
- OWASP, [Software Supply Chain Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html)

This policy is risk-based guidance, not a certification or legal opinion. Review it after material changes to repository visibility, ownership, infrastructure, contributors or security posture.
