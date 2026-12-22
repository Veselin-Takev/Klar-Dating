# PR Portfolio Follow-up — 2026-12-20

> Historischer Stichtags-Snapshot (2026-12-20) – für den aktuellen Stand siehe GitHub PRs/Issues und docs/PR_PORTFOLIO_REVALIDATION_2026-12-21.md.

**Repository:** `Veselin-Takev/Klar-Dating`  
**Revalidation date:** 2026-12-20 (MEZ)  
**Main baseline:** `main@3fc206ad69022ec8dfede3372021377621c51e18`  
**Method:** Read-only GitHub REST inspection of PR metadata, exact-head check runs, commit comparisons and the active repository ruleset.  
**Change scope:** Documentation only on the existing Draft PR #447 branch.  
**Production:** `productionApproved=false`; production remains **NO-GO**.

## 1. Executive decision

- PR #447 documentation follow-up is still Draft/Open. Its final observed head is `cec5db164765a3339ab6584869b3bf5dc9811d20`, based on the exact current main SHA above.
- PR #447 comparison: **3 ahead / 0 behind**, merge base equals current main; GitHub reports `mergeable=true`, `mergeable_state=clean`.
- All three PR #447 checks completed successfully on that exact head:
  - [validate — Run 50667676179](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50667676179/job/156344380552) — SUCCESS.
  - [Enterprise Compliance & Security Audit — Run 50667676180](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50667676180/job/156344380992) — SUCCESS.
  - [Vercel Preview Comments](https://github.com/Veselin-Takev/Klar-Dating/runs/156344436226) — SUCCESS.
- No merge, approval, Ready-for-review transition, repository setting change, source/workflow/dependency change or production action was performed.

## 2. Current PR portfolio — exact comparisons against main

| PR | State | Head SHA | Ahead / behind | Current exact-head checks | Current disposition |
| --- | --- | --- | ---: | --- | --- |
| [#447 Documentation portfolio audit](https://github.com/Veselin-Takev/Klar-Dating/pull/447) | Draft / Open | `cec5db164765a3339ab6584869b3bf5dc9811d20` | 3 / 0 | validate SUCCESS; Audit SUCCESS; Vercel SUCCESS | Keep Draft pending independent review; docs-only PR is not self-approved |
| [#446 External Reviewer & Project Protection Policy](https://github.com/Veselin-Takev/Klar-Dating/pull/446) | Draft / Open | `51c4f2e9d892397fc6c9f419a89eb6d3b86b0f8c` | 29 / 1 | validate SUCCESS; Audit SUCCESS; Vercel SUCCESS | Keep Draft; refresh against main and obtain independent review |
| [#439 WCAG 2.2 AA regression](https://github.com/Veselin-Takev/Klar-Dating/pull/439) | Draft / Open | `d4ae4776282b38828a3dd1076f2fb73a4d29fc3d` | 10 / 4 | validate SUCCESS; WCAG 2.2 AA SUCCESS; Audit SUCCESS; Vercel SUCCESS | GitHub reports `mergeable=false`, `mergeable_state=dirty`; resolve conflicts, refresh and rerun all checks; manual accessibility evidence still required |
| [#438 GitHub Actions dependency updates](https://github.com/Veselin-Takev/Klar-Dating/pull/438) | Open / not Draft | `cb0834699475edcf3dc9b7dfbd4f6816c839da86` | 1 / 4 | validate FAILURE; Audit FAILURE; Vercel SUCCESS | Do not merge; return to Draft during remediation; resolve immutable setup-node pin gate and triage 22 High development/supply-chain advisories |

The #439 and #438 historical check results remain attached to their exact old heads. Their green Vercel checks do not override the merge blockers or failed required checks.

## 3. Active main ruleset — verified configuration

Read-only inspection of repository ruleset **25756841**, `main – CI und PR-Pflicht`, returned:

- Enforcement: **active**; targets `refs/heads/main` and `refs/heads/release/*`.
- Deletion and non-fast-forward restrictions: enabled.
- Required status check: `validate`, strict up-to-date policy enabled, expected integration ID `15368`.
- Pull-request rule: enabled, but `required_approving_review_count=0`.
- `require_code_owner_review=false`.
- `dismiss_stale_reviews_on_push=false`.
- `require_last_push_approval=false`.
- `required_review_thread_resolution=false`.
- `require_extra_approval_for_unattributed_changes=true`.
- Allowed merge methods: merge, squash and rebase.
- No bypass actors; current connected identity reports `current_user_can_bypass=never`.

**Control assessment:** the ruleset enforces PR use and the strict `validate` check, but does not currently enforce an independent human approval, code-owner approval, stale-approval dismissal, approval of the most recent push or review-thread resolution. The “extra approval for unattributed changes” setting does not replace a general independent approval requirement.

**Recommendation (not executed):** establish a second authorized reviewer before relying on a required-approval rule; then consider requiring at least one independent approval, dismissing stale approvals on changed diffs, requiring approval of the latest reviewable push, requiring resolution of review threads, and using CODEOWNERS for security-sensitive workflow/governance paths. Verify that the policy is operationally satisfiable for this owner-operated repository before enforcement. Do not configure a self-approval exception.

## 4. Best-practice implications

1. **Exact-head evidence:** treat each check as valid only for the SHA it reports. Re-run after any commit or base refresh.
2. **Strict branch freshness:** preserve the active strict required-status-check policy; a behind branch must not be treated as merge-ready.
3. **Independent review:** a successful build is not a review. PRs authored by the repository owner need a separate authorized reviewer if approval is required.
4. **Workflow supply chain:** keep full immutable action SHAs and verify upstream repository identity, version/release provenance and the repository's approved pin policy. PR #438's pin checker must be reconciled against the authoritative approved revision; do not weaken the gate to make the PR green.
5. **Workflow lockfiles:** GitHub now documents `.github/workflows/actions.lock` as a stronger option because it can pin transitive action dependencies and source repository identity. This is a separate adoption project: first verify plan eligibility, supported workflows, reusable-workflow coverage, Dependabot integration, CODEOWNERS review and CI verification. Do not mix lockfile adoption into PR #438 or assume it is available/enforced for this repository.
6. **Dependency advisories:** classify each reported development/supply-chain advisory by package path, direct/transitive status, affected range, exploitability and fixed version. Do not run blanket latest upgrades or suppress findings without evidence.
7. **Accessibility:** automated WCAG checks do not replace documented manual keyboard, screen-reader, zoom/reflow, contrast/forced-colors and reduced-motion checks.

## 5. Prioritized next actions

1. **PR #438:** keep unmerged; move to Draft while remediating. Verify the approved `actions/setup-node` full SHA and pin-policy source, then triage all 22 High development/supply-chain findings. Re-run CI and Audit on the final exact head.
2. **PR #439:** inspect the four commits on main, reconcile the branch and resolve the merge conflict. Re-run full CI/WCAG/security gates and attach manual accessibility evidence before independent review.
3. **PR #446:** preserve the dated 2026-12-19 posture document as historical evidence; reconcile its one-commit divergence with current main and review all four changed files. Obtain independent review.
4. **PR #447:** all exact-head checks are green and branch is current; keep Draft until an independent reviewer examines the documentation and the verified ruleset-control gap. Do not merge automatically.
5. **Repository governance:** arrange a second authorized reviewer and prepare a separately approved ruleset/CODEOWNERS hardening proposal. No settings mutation is included here.

## 6. Scope and non-actions

This follow-up did not alter PR lifecycle, merge any PR, change rulesets/branch protection/permissions, add or modify CODEOWNERS, modify application code, tests, workflows, dependencies or lockfiles, run package installation, or perform any Cloud/Firebase/IAM/Firestore/Storage/TTL/scheduler/deployment/production operation. Standing P0 and Go-Live issues remain OPEN. `productionApproved=false`.

## 7. Sources

- [Current main commit](https://github.com/Veselin-Takev/Klar-Dating/commit/3fc206ad69022ec8dfede3372021377621c51e18)
- [Active repository ruleset 25756841](https://github.com/Veselin-Takev/Klar-Dating/rules/25756841)
- [PR #447](https://github.com/Veselin-Takev/Klar-Dating/pull/447) · [validate](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50667676179) · [Audit](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50667676180)
- [PR #446](https://github.com/Veselin-Takev/Klar-Dating/pull/446)
- [PR #439](https://github.com/Veselin-Takev/Klar-Dating/pull/439)
- [PR #438](https://github.com/Veselin-Takev/Klar-Dating/pull/438)
- [GitHub ruleset rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
- [GitHub secure use of Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [GitHub workflow dependency lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)
- [GitHub enforcing workflow lockfiles](https://docs.github.com/en/actions/how-tos/administer/enforce-workflow-lockfiles)

## PR #438 remediation follow-up — 2026-12-20

This section supersedes any earlier shorthand that described the 22 High findings as the hard-fail cause.

### Verified current state

- PR #438 is **Draft / Open**. It was converted back to Draft as a containment measure.
- A maintainer requested `@dependabot rebase` so the bot can refresh the grouped action update against current main. GitHub subsequently showed the Dependabot rebase-in-progress notice. At the last read, the branch head was still `cb0834699475edcf3dc9b7dfbd4f6816c839da86`, base SHA `702d92b21ae9340b51d69765f3b0202594446969`, and comparison to current main `3fc206ad69022ec8dfede3372021377621c51e18` remained 1 ahead / 4 behind. No manual edit was made to the Dependabot branch while its rebase was in progress.
- The six workflow-only changes are disjoint from the four main-side commits since the merge base. Main's four commits include dependency/runtime/auth and documentation changes; the PR changes only six `.github/workflows/*.yml` files.
- The failed Compliance & Security Audit comment on the old PR head explicitly classifies the Full Supply-Chain Audit (including development dependencies) as **ADVISORY**. The hard-fail gate failed at **Compliance & security**. Gitleaks, Production dependency audit and Build were **SKIPPED**, not passed.
- Therefore, the earlier 22 High development/supply-chain findings must not be presented as the hard-fail cause or as 22 production-runtime vulnerabilities. Their detailed package/advisory inventory still needs fresh post-rebase confirmation.

### Immediate remediation

1. Allow Dependabot to complete the rebase; verify the new PR head and exact comparison against main before making further changes.
2. Update the central policy constant `APPROVED_SETUP_NODE` in `phase2_work/scripts/toolchainPinPolicy.mjs` to the verified v7.2.0 commit `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`. Keep Bun SHA and Node/Bun versions unchanged. Extend/retain the regression test in `phase2_work/scripts/toolchain-pin-policy-check.mjs`; do not weaken the checker.
3. Review the `actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880` v6.3.0 behavior change: its Java problem matcher is opt-in. If the repository intends to preserve compiler annotations, explicitly set `problem-matcher: true` in the CI workflow and test/verify it.
4. Re-run the complete CI and compliance/security gate on the final exact PR head. Confirm Gitleaks, production dependency audit and build actually execute and pass; separately triage the full supply-chain advisory report. Do not equate skipped checks with success.
5. Keep PR Draft until branch freshness, all required checks, independent review and merge-readiness evidence are satisfied.

### Scope and safety

No workflow, policy, dependency, lockfile, cloud or production changes were made to PR #438 during this follow-up. The only PR #438 mutations were Draft conversion and the Dependabot rebase request. `productionApproved=false`; production remains NO-GO.

## PR #438 implementation update — 2026-12-20

Dependabot completed the requested rebase. The refreshed PR #438 branch was then updated with the narrow policy and workflow compatibility changes below.

- Refreshed PR head before remediation: `dcd85dcd33eb21bd64785309eb0fd7ebf7285187`; exact main comparison: 1 ahead / 0 behind.
- Current remediation head: `851e3c110a5eedd92cde1de4c93c94ab8eaa8c18`; exact main comparison: 4 ahead / 0 behind; GitHub reported mergeable but blocked pending checks.
- Updated `phase2_work/scripts/toolchainPinPolicy.mjs`: `APPROVED_SETUP_NODE` now equals the verified v7.2.0 commit `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`. Bun SHA and Node/Bun versions remain unchanged.
- Updated `phase2_work/scripts/toolchain-pin-policy-check.mjs` with a regression assertion that approved action pins are 40-character lowercase hexadecimal commit SHAs.
- Updated `.github/workflows/ci.yml` to set `problem-matcher: true` for `actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880`, preserving Java compiler annotations after the v6.3.0 behavior change.
- Revalidated the exact action commit objects in their official repositories: setup-node `8fccf151...`, setup-java `d1374f8...`, attest `8328c6e7...`, stale `4391f3da...`. All are full 40-character immutable commit references.
- Current exact-head checks: [Klar Enterprise CI run 50673481979](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673481979) and [Enterprise Compliance & Security Audit Gate run 50673482005](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673482005) were **IN_PROGRESS** at the last observation; Vercel Preview Comments was **SUCCESS** on the exact head. No CI or Audit success is claimed yet.

### Remaining gates

Keep PR #438 Draft. Await exact-head CI and Audit completion. Inspect the full run outcomes and logs; require actual success for validate, compliance/security, Gitleaks, production dependency audit and build. The full supply-chain audit remains separately advisory but all findings should be triaged. Obtain independent review after the final SHA is stable. No merge or production action is authorized by these results.

## Additional PR #438 gate reconciliation — 2026-12-20

The first CI run on remediation head `851e3c110a5eedd92cde1de4c93c94ab8eaa8c18` passed the updated toolchain pin checks and the new 40-hex regression test, but failed later in `check-release-workflow.mjs`: the release workflow had advanced `actions/attest` to `8328c6e79c9e5a3aad215ba0398509307198c365`, while the central release-workflow guard still required the old `b60c2628ab941b449db82e38ba8d500980ce8a54`.

The central guard in `phase2_work/scripts/check-release-workflow.mjs` was updated to the same verified immutable SHA. The latest PR #438 head is now `0cd86350449a0abc0e32565f75973ec780fb8438`, still 5 ahead / 0 behind main. New exact-head CI run [50673613704](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673613704) was **IN_PROGRESS** and Audit run [50673613705](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673613705) was **PENDING** at the last observation. Vercel Preview Comments was **SUCCESS**. The previous run's failure is not evidence that the new head passed; wait for its own results.

Keep PR #438 Draft. The updated release guard is a source-policy change within the same scoped action-update PR; it does not change release permissions, trigger behavior, deployment settings or production approval.

## Final exact-head verification — PR #438 and documentation follow-up — 2026-12-20

This section supersedes the earlier in-progress status above:

- PR [#438](https://github.com/Veselin-Takev/Klar-Dating/pull/438) remains **Draft / Open / Unmerged** at `0cd86350449a0abc0e32565f75973ec780fb8438`. Compared with `main@3fc206ad69022ec8dfede3372021377621c51e18`: **5 ahead / 0 behind**, merge base equals main; GitHub reports mergeable. This is not review approval.
- Klar Enterprise CI [run 50673613704](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673613704): **SUCCESS** on the exact head; validate job completed successfully.
- Enterprise Compliance & Security Audit Gate [run 50673613705](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673613705): **SUCCESS** on the exact same head; audit job completed successfully.
- The remediation aligns the central setup-node policy with immutable SHA `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`, adds a 40-hex action-SHA regression assertion, preserves Java compiler annotations with `problem-matcher: true`, and aligns the release-workflow guard with immutable `actions/attest` SHA `8328c6e79c9e5a3aad215ba0398509307198c365`. Bun SHA and Node/Bun versions were unchanged.
- The prior 22 High findings were advisory full supply-chain/development-dependency findings, not 22 production-runtime vulnerabilities or the original hard-fail cause. Old Gitleaks/production dependency/build checks were skipped, not passed; the new exact-head Audit run is SUCCESS.
- PR [#447](https://github.com/Veselin-Takev/Klar-Dating/pull/447) at pre-update head `b4269ed72a9859d507ee70c4f2a415900902f61c` was Draft/Open/Unmerged, 15 ahead / 0 behind the same main baseline, mergeable. Its exact-head CI [50673662292](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673662292) and Audit [50673662569](https://github.com/Veselin-Takev/Klar-Dating/actions/runs/50673662569) both completed SUCCESS. This consolidated docs update advances #447; verify its new-head checks separately and do not chase their own Run IDs with another docs-only commit.
- No independent reviewer approval is evidenced. Keep both PRs Draft pending independent review and explicit owner authorization. No merge or auto-merge is authorized.

Governance remains unchanged: `productionApproved=false`; production **NO-GO**; P0 #47/#48/#55/#56/#70/#202/#254/#371/#373/#374 and Go-Live #8 remain **OPEN**. No live Cloud/IAM/Firebase/Firestore/Storage/Rules/TTL/scheduler/secret/token/deployment or production mutation was performed.
