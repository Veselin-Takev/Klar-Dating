import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildGitDiffArgs,
  classifyChangedPaths,
  findNewDiagnostics,
  markdownDiagnosticKey,
  parseGitPathOutput,
  parseGitTreeEntryOutput,
} from "./lint-changed-files.mjs";

const base = "d05231cc34c6d7c024c779009a4f0a7c8c519c65";
const head = "d6d51a1e99ec8ef50572310e841976f384245353";

test("pull_request diff uses merge-base comparison and ACMR filtering", () => {
  assert.deepEqual(buildGitDiffArgs("pull_request", base, head), [
    "diff", "--name-only", "-z", "--diff-filter=ACMR", "--find-renames", "--find-copies=40%", base + "..." + head, "--",
  ]);
});

test("push diff compares the before and after commits directly", () => {
  assert.deepEqual(buildGitDiffArgs("push", base, head), [
    "diff", "--name-only", "-z", "--diff-filter=ACMR", "--find-renames", "--find-copies=40%", base, head, "--",
  ]);
});

test("Git tree output distinguishes absent paths from present blobs", () => {
  const blobSha = "a".repeat(40);
  const entry = "100644 blob " + blobSha + "\tphase2_work/src/example.ts" + String.fromCharCode(0);
  assert.equal(parseGitTreeEntryOutput(entry, "phase2_work/src/example.ts"), blobSha);
  assert.equal(parseGitTreeEntryOutput("", "phase2_work/src/new.ts"), null);
});

test("malformed and non-blob tree entries fail closed", () => {
  assert.throws(() => parseGitTreeEntryOutput("malformed-entry", "phase2_work/src/example.ts"), /Malformed git ls-tree/);
  const treeEntry = "040000 tree " + "b".repeat(40) + "\tphase2_work/src/example.ts" + String.fromCharCode(0);
  assert.throws(() => parseGitTreeEntryOutput(treeEntry, "phase2_work/src/example.ts"), /Expected a Git blob/);
});

test("Git NUL-delimited file lists preserve spaces and separate paths", () => {
  const nul = String.fromCharCode(0);
  assert.deepEqual(parseGitPathOutput(["path with spaces.ts", "docs/changed.md", ""].join(nul)), [
    "path with spaces.ts",
    "docs/changed.md",
  ]);
});

test("unknown events and incomplete SHAs fail closed", () => {
  assert.throws(() => buildGitDiffArgs("workflow_dispatch", base, head), /Unsupported GitHub event/);
  assert.throws(() => buildGitDiffArgs("pull_request", "invalid", head), /40-character commit SHAs/);
  assert.throws(() => buildGitDiffArgs("pull_request", base, base), /must be different/);
  assert.throws(() => buildGitDiffArgs("push", base, undefined), /40-character commit SHAs/);
});

test("changed paths are classified deterministically and vendored Markdown is excluded", () => {
  const classified = classifyChangedPaths([
    "README.md",
    "phase2_work/src/App.tsx",
    "phase2_work/scripts/lint-changed-files.mjs",
    "functions/src/index.ts",
    "functions/node_modules/pkg/README.md",
    "phase2_work/docs/api/generated.md",
    "node_modules/pkg/README.md",
    "phase2_work/tests/lint-changed-files.test.mjs",
    "package.json",
    "docs/HANDOVER_STATUS.md",
  ]);
  assert.deepEqual(classified.code, [
    "functions/src/index.ts",
    "phase2_work/scripts/lint-changed-files.mjs",
    "phase2_work/src/App.tsx",
    "phase2_work/tests/lint-changed-files.test.mjs",
  ]);
  assert.deepEqual(classified.markdown, ["README.md", "docs/HANDOVER_STATUS.md"]);
});

test("MD041 ratchet counts the file-level first-line finding despite a changed title", () => {
  const baseline = markdownDiagnosticKey({
    ruleNames: ["MD041"],
    ruleDescription: "First line in a file should be a top-level heading",
    errorContext: "## Previous status section",
    lineNumber: 1,
  }, "## Previous status section");
  const current = markdownDiagnosticKey({
    ruleNames: ["MD041"],
    ruleDescription: "First line in a file should be a top-level heading",
    errorContext: "## Issue 450 ratchet",
    lineNumber: 1,
  }, "## Issue 450 ratchet");

  assert.equal(current, baseline);
});

test("non-file-level Markdown findings retain line-content context", () => {
  const baseline = markdownDiagnosticKey({
    ruleNames: ["MD022/blanks-around-headings"],
    ruleDescription: "Headings should be surrounded by blank lines",
    errorContext: "## Old section",
    lineNumber: 4,
  }, "## Old section");
  const current = markdownDiagnosticKey({
    ruleNames: ["MD022/blanks-around-headings"],
    ruleDescription: "Headings should be surrounded by blank lines",
    errorContext: "## New section",
    lineNumber: 4,
  }, "## New section");

  assert.notEqual(current, baseline);
});

test("baseline findings are allowed only up to their previous multiplicity", () => {
  const baseline = [{ key: "old" }, { key: "old" }, { key: "resolved" }];
  const current = [{ key: "old" }, { key: "new" }];
  const comparison = findNewDiagnostics(baseline, current, (item) => item.key);
  assert.equal(comparison.baselineCount, 3);
  assert.equal(comparison.currentCount, 2);
  assert.equal(comparison.resolvedCount, 2);
  assert.deepEqual(comparison.newDiagnostics, [{ key: "new" }]);
});

test("diagnostic ratchet does not confuse line-number movement with a new finding", () => {
  const comparison = findNewDiagnostics(
    [{ key: "no-undef|console" }],
    [{ key: "no-undef|console" }],
    (item) => item.key,
  );
  assert.equal(comparison.newDiagnostics.length, 0);
  assert.equal(comparison.resolvedCount, 0);
});
