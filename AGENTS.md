# Repository Agent Governance

These rules are binding for every AI agent and automated coding assistant working in this repository.

## Docs-as-Code is mandatory

Whenever a change affects **pull-request status or dependency order, dependency versions or policy, CI/CD workflows or gates, or architecture/security invariants**, the agent MUST:

1. Read and verify the current repository state and the exact target branch/commit before editing.
2. Review and update `docs/HANDOVER_STATUS.md` to reflect the resulting handover state, blockers, dependencies and evidence.
3. Review and update `docs/CI_CD_AND_SECURITY_GATES.md` to reflect any changed workflows, validation commands, security controls, toolchain or release-gate behavior.
4. If either document is genuinely unaffected, explicitly record that it was reviewed and is not applicable in the PR description or change record. Do not silently skip the review.
5. Keep all statements evidence-based: identify the exact commit/PR, workflow run and conclusion where applicable. Mark missing or unverified evidence as `[TO VERIFY]`; never infer PASS.

Documentation updates are part of the same change and must be included before the work is considered complete. Do not claim Docs-as-Code compliance based only on a review that did not reconcile changed facts.

## Quality validation gates

- Keep `typecheck` as the no-emit TypeScript validation across `tsconfig.json`, `tsconfig.server.json`, and `tsconfig.tests.json`.
- Preserve the full-repository scripts unchanged: `npm run lint` invokes `eslint .`; `npm run docs:lint` invokes the repository Markdownlint command. Do not repurpose either script as a diff-only alias.
- The blocking CI ratchet invokes `scripts/lint-changed-files.mjs` for both ESLint and Markdownlint. On pull requests it compares the exact base/head commits with `git diff --diff-filter=ACMR`; on main pushes it compares the event's before/after commits. It lints every changed JS/TS and project Markdown path and compares diagnostics against the same path on the base commit.
- A new or increased diagnostic (including warnings), missing commit/file data, unsupported event, failed Git command, parser/configuration failure, or linter exception MUST fail closed. No changed files for a lint class produces an explicit PASS message. Markdownlint excludes vendored `node_modules` paths and the existing generated `phase2_work/docs/api` surface.
- Diff-scoped Fail-Closed becomes the blocking mainline mode after PR #453 merges. Full-repository enforcement remains deferred until the measured legacy backlog is burned down: **1,706 ESLint errors** and **959 first-party Markdownlint findings** (the exact pre-ratchet CI baseline; ESLint also reported 47 warnings). Keep the backlog visible and do not weaken lint rules to hide it.
- Do not add `continue-on-error`, warning-only wrappers, or silent fallbacks. Keep every GitHub Action reference pinned to an immutable 40-character commit SHA.

## Release authorization invariant

`productionApproved=false` MUST remain unchanged for all agent work unless an explicitly authorized release decision changes it. No AI agent may infer production approval from green CI, merged code, a successful preview deployment, or a passing review. Without explicit authorization, preserve NO-GO and do not perform production deployment or cloud/IAM mutations.

## Branch and scope discipline

- Work only on the explicitly authorized feature branch; never commit directly to `main`.
- Respect task-specific protected PRs, branches, files and operational boundaries.
- Do not merge, close, mark ready, or otherwise change PR lifecycle state unless explicitly authorized.
- Treat missing CI/security evidence as unverified, not successful.
- Keep changes narrowly scoped and report exact commit SHAs and validation evidence.

## Anti-SHA-Chasing and evidence lifecycle

Agents MUST distinguish an immutable verified integration baseline from the moving HEAD of an active pull request.

1. Record exact verified `main` HEADs, prior merge SHAs, and completed CI/Audit workflow Run IDs and conclusions in `docs/HANDOVER_STATUS.md` and `docs/CI_CD_AND_SECURITY_GATES.md`. Name the exact SHA each result validates; never transfer results to another SHA.
2. For an active PR, identify its branch and mark its own pending or not-yet-observed CI and Audit results `[TO VERIFY]` in the handover docs. Keep the PR number and current PR HEAD in GitHub PR metadata and the final handover report; do not require a recursive source-doc commit merely to embed a moving self-referential PR HEAD. Missing or in-progress runs are not PASS.
3. Once the active PR's own workflows complete, report their exact Run IDs, `head_sha`, status, and conclusion in the PR/final handover report. Do NOT create a recursive commit or follow-up PR solely to add that PR's self-referencing Run IDs to its own source docs: that changes the PR HEAD and invalidates the exact-HEAD evidence being recorded.
4. Do not chase a moving SHA with documentation-only commits for checks belonging to the same active PR. A new commit is justified only by a substantive code, test, policy, or independently necessary documentation change. Re-run exact-HEAD gates only when the validated HEAD changes or required evidence is genuinely missing.
5. Preserve previously verified baseline evidence as immutable history. If `main` advances, record the new baseline separately; do not rewrite or relabel prior verification.

This rule complements Docs-as-Code and the `productionApproved=false` invariant; it does not waive required documentation or validation.