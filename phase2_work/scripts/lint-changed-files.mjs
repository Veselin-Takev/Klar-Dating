import { execFileSync, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { error as logError, log as logInfo } from "node:console";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { ESLint } from "eslint";
import { lint as markdownlint } from "markdownlint/promise";

const CODE_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;
const MARKDOWN_EXTENSION = /\.(?:md|markdown|mdx)$/i;
const SHA_PATTERN = /^[a-f0-9]{40}$/i;

export function buildGitDiffArgs(eventName, baseSha, headSha) {
  if (!SHA_PATTERN.test(baseSha || "") || !SHA_PATTERN.test(headSha || "")) {
    throw new Error("CI_BASE_SHA and CI_HEAD_SHA must be full 40-character commit SHAs.");
  }
  if (baseSha.toLowerCase() === headSha.toLowerCase()) {
    throw new Error("Base and head SHAs must be different for diff-scoped lint.");
  }
  if (eventName === "pull_request") {
    return ["diff", "--name-only", "-z", "--diff-filter=ACMR", "--find-renames", "--find-copies=40%", baseSha + "..." + headSha, "--"];
  }
  if (eventName === "push") {
    return ["diff", "--name-only", "-z", "--diff-filter=ACMR", "--find-renames", "--find-copies=40%", baseSha, headSha, "--"];
  }
  throw new Error("Unsupported GitHub event for diff-scoped lint: " + (eventName || "(missing)") + ".");
}

function hasNodeModulesSegment(repoPath) {
  return repoPath.replaceAll("\\", "/").split("/").includes("node_modules");
}

export function classifyChangedPaths(paths) {
  const uniquePaths = [...new Set(paths)].sort();
  return {
    code: uniquePaths.filter((repoPath) => CODE_EXTENSION.test(repoPath) && !hasNodeModulesSegment(repoPath)),
    markdown: uniquePaths.filter((repoPath) => {
      const normalized = repoPath.replaceAll("\\", "/");
      return MARKDOWN_EXTENSION.test(normalized)
        && !hasNodeModulesSegment(normalized)
        && normalized !== "phase2_work/docs/api"
        && !normalized.startsWith("phase2_work/docs/api/");
    }),
  };
}

function getSourceLine(source, lineNumber) {
  const index = Number(lineNumber) - 1;
  return index >= 0 ? (source.split(/\r?\n/)[index] || "").trim() : "";
}

export function eslintDiagnosticKey(diagnostic, source) {
  return JSON.stringify([
    diagnostic.ruleId || "fatal",
    diagnostic.severity || 2,
    diagnostic.messageId || "",
    diagnostic.message || "",
    getSourceLine(source, diagnostic.line),
  ]);
}

export function markdownDiagnosticKey(diagnostic, source) {
  const ruleName = (diagnostic.ruleNames && diagnostic.ruleNames[0]) || diagnostic.ruleName || "unknown";
  const stableFields = [
    ruleName,
    diagnostic.ruleDescription || "",
    diagnostic.errorDetail || "",
  ];
  if (ruleName === "MD041" || ruleName.startsWith("MD041/")) {
    // MD041 is a file-level first-line rule. Its finding count is stable even when
    // the changed title text differs between base and head.
    return JSON.stringify(stableFields);
  }
  return JSON.stringify([
    ...stableFields,
    diagnostic.errorContext || "",
    getSourceLine(source, diagnostic.lineNumber),
  ]);
}

export function findNewDiagnostics(baseline, current, keyOf) {
  const remainingBaseline = new Map();
  for (const diagnostic of baseline) {
    const key = keyOf(diagnostic);
    remainingBaseline.set(key, (remainingBaseline.get(key) || 0) + 1);
  }
  const newDiagnostics = [];
  for (const diagnostic of current) {
    const key = keyOf(diagnostic);
    const available = remainingBaseline.get(key) || 0;
    if (available > 0) remainingBaseline.set(key, available - 1);
    else newDiagnostics.push(diagnostic);
  }
  const resolvedCount = [...remainingBaseline.values()].reduce((sum, count) => sum + count, 0);
  return { baselineCount: baseline.length, currentCount: current.length, resolvedCount, newDiagnostics };
}

function runGit(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error("Git command failed closed (" + args.join(" ") + "): " + detail);
  }
}

function assertCommitExists(sha, repoRoot) {
  const result = spawnSync("git", ["cat-file", "-e", sha + "^{commit}"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (result.error || result.status !== 0) {
    throw new Error("Required comparison commit " + sha + " is unavailable; refusing to skip lint.");
  }
}

function getChangedPaths(repoRoot, eventName, baseSha, headSha) {
  assertCommitExists(baseSha, repoRoot);
  assertCommitExists(headSha, repoRoot);
  return parseGitPathOutput(runGit(buildGitDiffArgs(eventName, baseSha, headSha), repoRoot));
}

export function parseGitPathOutput(output) {
  const paths = output.split("\0").filter(Boolean);
  for (const repoPath of paths) {
    const normalized = repoPath.replaceAll("\\", "/");
    if (normalized.startsWith("/") || normalized.split("/").includes("..")) {
      throw new Error("Git returned a path outside the repository: " + repoPath);
    }
  }
  return paths;
}

export function parseGitTreeEntryOutput(output, expectedPath) {
  const entries = output.split("\0").filter(Boolean);
  let matchedBlobSha = null;
  for (const entry of entries) {
    const separator = entry.indexOf("\t");
    if (separator < 0) throw new Error("Malformed git ls-tree entry for " + expectedPath + ".");
    const metadata = entry.slice(0, separator).split(" ");
    const entryPath = entry.slice(separator + 1);
    if (entryPath !== expectedPath) continue;
    if (metadata.length !== 3 || metadata[1] !== "blob" || !SHA_PATTERN.test(metadata[2] || "")) {
      throw new Error("Expected a Git blob for " + expectedPath + ".");
    }
    if (matchedBlobSha !== null) throw new Error("Duplicate Git tree entries for " + expectedPath + ".");
    matchedBlobSha = metadata[2];
  }
  return matchedBlobSha;
}

function readGitFile(repoRoot, sha, repoPath) {
  const listing = runGit(["--literal-pathspecs", "ls-tree", "-z", sha, "--", repoPath], repoRoot);
  const blobSha = parseGitTreeEntryOutput(listing, repoPath);
  if (blobSha === null) return null;

  const blob = spawnSync("git", ["cat-file", "-e", blobSha], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (blob.error || blob.status !== 0) {
    const detail = blob.error ? blob.error.message : (blob.stderr || "blob object unavailable");
    throw new Error("Required comparison blob " + blobSha + " for " + sha + ":" + repoPath
      + " is unavailable: " + detail);
  }
  return runGit(["show", sha + ":" + repoPath], repoRoot);
}

function decorateDiagnostics(diagnostics, source, kind) {
  return diagnostics.map((diagnostic) => ({
    diagnostic,
    key: kind === "eslint"
      ? eslintDiagnosticKey(diagnostic, source)
      : markdownDiagnosticKey(diagnostic, source),
  }));
}

function diagnosticLocation(repoPath, diagnostic, markdown) {
  const line = markdown ? diagnostic.lineNumber : diagnostic.line;
  const column = markdown ? (diagnostic.errorRange && diagnostic.errorRange[0]) : diagnostic.column;
  const rule = markdown
    ? ((diagnostic.ruleNames && diagnostic.ruleNames[0]) || diagnostic.ruleName || "unknown")
    : diagnostic.ruleId || "fatal";
  const detail = markdown
    ? [diagnostic.errorDetail, diagnostic.errorContext].filter(Boolean).join(" ")
    : diagnostic.message;
  return repoPath + ":" + (line || 0) + ":" + (column || 0) + " " + rule + ": " + (detail || "");
}

async function lintEslintFiles(repoRoot, projectRoot, baseSha, headSha, repoPaths) {
  if (repoPaths.length === 0) {
    logInfo("PASS ESLint: no changed JavaScript or TypeScript files in ACMR scope.");
    return;
  }
  const eslint = new ESLint({ cwd: projectRoot });
  let totalNew = 0;
  for (const repoPath of repoPaths) {
    const baselineSource = readGitFile(repoRoot, baseSha, repoPath);
    const headSource = readGitFile(repoRoot, headSha, repoPath);
    if (headSource === null) throw new Error("Changed code path " + repoPath + " is absent from the requested head.");
    const absolutePath = path.resolve(repoRoot, repoPath);
    const baselineMessages = baselineSource === null
      ? []
      : (await eslint.lintText(baselineSource, { filePath: absolutePath })).flatMap((result) => result.messages);
    const currentMessages = (await eslint.lintText(headSource, { filePath: absolutePath })).flatMap((result) => result.messages);
    const comparison = findNewDiagnostics(
      decorateDiagnostics(baselineMessages, baselineSource || "", "eslint"),
      decorateDiagnostics(currentMessages, headSource, "eslint"),
      (entry) => entry.key,
    );
    totalNew += comparison.newDiagnostics.length;
    logInfo("ESLint " + repoPath + ": baseline=" + comparison.baselineCount
      + ", head=" + comparison.currentCount + ", resolved=" + comparison.resolvedCount
      + ", new=" + comparison.newDiagnostics.length);
    for (const entry of comparison.newDiagnostics) logError(diagnosticLocation(repoPath, entry.diagnostic, false));
  }
  if (totalNew > 0) throw new Error("ESLint ratchet failed: " + totalNew + " new diagnostic(s) across changed code files.");
  logInfo("PASS ESLint ratchet: " + repoPaths.length + " changed code file(s), 0 new diagnostics.");
}

async function lintMarkdownFiles(repoRoot, projectRoot, baseSha, headSha, repoPaths) {
  if (repoPaths.length === 0) {
    logInfo("PASS Markdownlint: no changed project Markdown files in ACMR scope.");
    return;
  }
  const config = JSON.parse(await readFile(path.join(projectRoot, ".markdownlint.json"), "utf8"));
  let totalNew = 0;
  for (const repoPath of repoPaths) {
    const baselineSource = readGitFile(repoRoot, baseSha, repoPath);
    const headSource = readGitFile(repoRoot, headSha, repoPath);
    if (headSource === null) throw new Error("Changed Markdown path " + repoPath + " is absent from the requested head.");
    const absolutePath = path.resolve(repoRoot, repoPath);
    const baselineResult = baselineSource === null
      ? {}
      : await markdownlint({ strings: { [absolutePath]: baselineSource }, config });
    const currentResult = await markdownlint({ strings: { [absolutePath]: headSource }, config });
    const baselineDiagnostics = baselineResult[absolutePath] || Object.values(baselineResult)[0] || [];
    const currentDiagnostics = currentResult[absolutePath] || Object.values(currentResult)[0] || [];
    const comparison = findNewDiagnostics(
      decorateDiagnostics(baselineDiagnostics, baselineSource || "", "markdownlint"),
      decorateDiagnostics(currentDiagnostics, headSource, "markdownlint"),
      (entry) => entry.key,
    );
    totalNew += comparison.newDiagnostics.length;
    logInfo("Markdownlint " + repoPath + ": baseline=" + comparison.baselineCount
      + ", head=" + comparison.currentCount + ", resolved=" + comparison.resolvedCount
      + ", new=" + comparison.newDiagnostics.length);
    for (const entry of comparison.newDiagnostics) logError(diagnosticLocation(repoPath, entry.diagnostic, true));
  }
  if (totalNew > 0) throw new Error("Markdownlint ratchet failed: " + totalNew + " new diagnostic(s) across changed Markdown files.");
  logInfo("PASS Markdownlint ratchet: " + repoPaths.length + " changed Markdown file(s), 0 new diagnostics.");
}

async function main() {
  const mode = process.argv[2];
  if (mode !== "eslint" && mode !== "markdownlint") {
    throw new Error("Usage: node scripts/lint-changed-files.mjs <eslint|markdownlint>");
  }
  const eventName = process.env.CI_EVENT_NAME;
  const baseSha = process.env.CI_BASE_SHA;
  const headSha = process.env.CI_HEAD_SHA;
  const workingDirectory = process.cwd();
  const repoRoot = runGit(["rev-parse", "--show-toplevel"], workingDirectory).trim();
  const projectRoot = path.join(repoRoot, "phase2_work");
  if (path.resolve(workingDirectory) !== path.resolve(projectRoot)) {
    throw new Error("Run this script from phase2_work; actual cwd is " + workingDirectory + ".");
  }
  const changedPaths = getChangedPaths(repoRoot, eventName, baseSha, headSha);
  const classified = classifyChangedPaths(changedPaths);
  logInfo("Diff scope " + eventName + ": base=" + baseSha + ", head=" + headSha
    + ", ACMR paths=" + changedPaths.length + ", code=" + classified.code.length
    + ", markdown=" + classified.markdown.length);
  if (mode === "eslint") await lintEslintFiles(repoRoot, projectRoot, baseSha, headSha, classified.code);
  else await lintMarkdownFiles(repoRoot, projectRoot, baseSha, headSha, classified.markdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    logError("FAIL diff-scoped lint: " + message);
    process.exitCode = 1;
  });
}
