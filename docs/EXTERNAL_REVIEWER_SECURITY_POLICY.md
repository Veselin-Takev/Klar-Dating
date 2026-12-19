# Klar External Reviewer & Project Protection Policy

**Version:** 1.0  
**Owner:** Repository owner  
**Last reviewed:** 2026-12-19  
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
|---|---|---|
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

The current observed ruleset requires `validate` but has zero required approving reviews and does not require CODEOWNERS review or conversation resolution. Those are known governance gaps, not assumed protections. Any change to rulesets or repository security settings requires a separate owner-approved task; this documentation PR does not change settings.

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
|---|---|---|---|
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

## 12. References

- GitHub, [Quickstart for securing your repository](https://docs.github.com/en/code-security/getting-started/quickstart-for-securing-your-repository)
- GitHub, [Protecting against security threats](https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats)
- GitHub, [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
- GitHub, [About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- GitHub, [Secure use reference for GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- NIST, [SP 800-218 Secure Software Development Framework (SSDF)](https://csrc.nist.gov/pubs/sp/800/218/final)
- OWASP, [Software Supply Chain Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html)

This policy is risk-based guidance, not a certification or legal opinion. Review it after material changes to repository visibility, ownership, infrastructure, contributors or security posture.
