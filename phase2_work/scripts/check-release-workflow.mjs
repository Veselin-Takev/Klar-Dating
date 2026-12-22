import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const workflowDir = path.join(repoRoot, ".github", "workflows");
const file = path.join(workflowDir, "release.yml");
const text = fs.readFileSync(file, "utf8");
const identityText = fs.readFileSync(path.join(scriptDir, "write-release-identity.mjs"), "utf8");
const failures = [];
const releaseApprovalText = fs.readFileSync(path.join(scriptDir, 'check-production-release-approval.mjs'), 'utf8');
const packageScripts = JSON.parse(fs.readFileSync(path.join(scriptDir, '..', 'package.json'), 'utf8')).scripts;
if (!String(packageScripts['check:enterprise'] ?? '').includes('npm run check:release-go-evidence') ||
    !String(packageScripts['check:release-go-evidence'] ?? '').includes('test-release-go-evidence.mjs')) {
  failures.push('Enterprise CI must execute the fail-closed GO release evidence regression suite.');
}

if (!releaseApprovalText.includes('collectReleaseApprovalFailures') ||
    !releaseApprovalText.includes('RELEASE_MANIFEST.json') ||
    !releaseApprovalText.includes('GO_LIVE_CHECKLIST.md')) {
  failures.push('Production approval must verify the repository manifest and Go-Live evidence, not just a protected variable.');
}

const releaseImage = 'ghcr.io/${{ github.repository_owner }}/klar-app';
if (!text.includes("id-token: write") || !text.includes("attestations: write") || !text.includes("artifact-metadata: write") || !text.includes("uses: actions/attest@8328c6e79c9e5a3aad215ba0398509307198c365") || !text.includes(`subject-name: ${releaseImage}`) || !text.includes("subject-digest: ${{ env.KLAR_RELEASE_DIGEST }}") || !text.includes("push-to-registry: true")) {
  failures.push("Production container release must generate a GitHub-signed provenance attestation bound to the immutable image digest.");
}
const hasDirectRepositoryOwnerInterpolation = /\$\{\{\s*github\.repository_owner\s*\}\}/;
function runBlocksContainDirectRepositoryOwnerInterpolation(workflowText) {
  const lines = workflowText.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const runMatch = lines[index].match(/^(\s*)run:\s*(.*)$/);
    if (!runMatch) continue;
    if (hasDirectRepositoryOwnerInterpolation.test(runMatch[2])) return true;
    if (!/^[|>]/.test(runMatch[2].trim())) continue;

    const runIndent = runMatch[1].length;
    for (let bodyIndex = index + 1; bodyIndex < lines.length; bodyIndex += 1) {
      const bodyLine = lines[bodyIndex];
      if (!bodyLine.trim()) continue;
      const bodyIndent = bodyLine.match(/^\s*/)[0].length;
      if (bodyIndent <= runIndent) break;
      if (hasDirectRepositoryOwnerInterpolation.test(bodyLine)) return true;
    }
  }
  return false;
}

const workflowFiles = fs.readdirSync(workflowDir).filter(name => /\.ya?ml$/.test(name));
for (const workflowFile of workflowFiles) {
  const workflowText = fs.readFileSync(path.join(workflowDir, workflowFile), "utf8");
  const matches = workflowText.match(/^\s*-?\s*uses:\s*[^@\s]+@([^\s#]+)(?:\s+#.*)?$/gm) ?? [];
  for (const match of matches) {
    const ref = match.match(/@([^\s#]+)/)?.[1] ?? "";
    if (!/^[0-9a-f]{40}$/.test(ref)) {
      failures.push(workflowFile + ': GitHub Action ref must be pinned to a full 40-character commit SHA (found ' + ref + ').');
    }
  }
  if (runBlocksContainDirectRepositoryOwnerInterpolation(workflowText)) {
    failures.push(workflowFile + ': run: blocks must not interpolate github.repository_owner directly; pass it through an env variable.');
  }
}

if (!/on:\n\s+push:\n\s+tags:\s*\[\'v\*\.\*\.\*\'\]/.test(text)) {
  failures.push("Production release must be triggered only by semver-like v*.*.* tags.");
}
if (/^\s+workflow_dispatch:/m.test(text)) {
  failures.push("Production release must not be manually dispatchable without an explicit tag contract.");
}
if (/ghcr\.io\/veselin8606-source\/klar-app@/.test(text)) {
  failures.push("Production workflow must not hard-code a historical container registry owner.");
}
const manifestRenderBlock = text
  .split('      - name: Render immutable deployment manifests\n')[1]
  ?.split('\n      - ')[0] ?? '';
const manifestRenderLines = manifestRenderBlock.split(/\r?\n/);
const manifestEnvIndex = manifestRenderLines.findIndex(line => /^ {8}env:\s*$/.test(line));
let manifestOwnerEnvPresent = false;
if (manifestEnvIndex !== -1) {
  for (let index = manifestEnvIndex + 1; index < manifestRenderLines.length; index += 1) {
    const line = manifestRenderLines[index];
    if (line.trim() && (line.match(/^\s*/)[0].length <= 8)) break;
    if (/^ {10}KLAR_RELEASE_REPOSITORY_OWNER:\s*\$\{\{\s*github\.repository_owner\s*\}\}\s*$/.test(line)) {
      manifestOwnerEnvPresent = true;
      break;
    }
  }
}
if (!manifestOwnerEnvPresent) {
  failures.push('Manifest rendering must bind github.repository_owner to KLAR_RELEASE_REPOSITORY_OWNER in the step env block.');
}
const manifestRunLineIndex = manifestRenderLines.findIndex(line => /^ {8}run:\s*[|>]/.test(line));
const manifestRunLines = manifestRunLineIndex === -1
  ? []
  : manifestRenderLines.slice(manifestRunLineIndex + 1);
const manifestRenderCommand = manifestRunLines.find(line => /\bnode\s+scripts\/release-manifests\.mjs\s+render\b/.test(line)) ?? '';
if (!/\bnode\s+scripts\/release-manifests\.mjs\s+render\s+["']?ghcr\.io\/\$KLAR_RELEASE_REPOSITORY_OWNER\/klar-app@\$\{KLAR_RELEASE_DIGEST\}["']?(?:\s|$)/.test(manifestRenderCommand)) {
  failures.push('Manifest render command must use the env-bound repository owner and immutable @${KLAR_RELEASE_DIGEST} image reference.');
}
if (!text.includes('KLAR_PRODUCTION_RELEASE_APPROVED: ${{ vars.KLAR_PRODUCTION_RELEASE_APPROVED }}')) {
  failures.push("Production release must require an explicit protected-environment approval variable before artifact publication.");
}
if (!text.includes('run: node scripts/check-production-release-approval.mjs')) {
  failures.push("Production release approval gate is missing.");
}
if (!text.includes('node scripts/write-release-identity.mjs')) {
  failures.push("Production release must generate exact commit/tag/run/image identity evidence before publication.");
}
if (!text.includes('node scripts/write-release-identity.mjs') || !text.includes('path: phase2_work/release/')) {
  failures.push("Production release evidence must generate and upload release/build-identity.json with the release evidence directory.");
}
if (!text.includes('release/build-identity.json') || !text.includes('release/functions-build-identity.json') || !text.includes('release/SHA256SUMS')) {
  failures.push("Release identity evidence must cover both application and Firebase Functions identities before publication.");
}
if (!text.includes('node scripts/write-functions-release-identity.mjs')) {
  failures.push("Production release must generate an exact Firebase Functions build identity after the Functions build.");
}
if (!text.includes('node scripts/check-release-artifact-hygiene.mjs')) {
  failures.push("Production release must run the release artifact hygiene gate before packaging.");
}
if (!text.includes('node scripts/write-functions-release-identity.mjs')) {
  failures.push("Production release must generate an exact Firebase Functions build identity after the Functions build.");
}
if (!text.includes("provenance: mode=max") && !text.includes("--provenance=mode=max")) {
  failures.push("Production container builds must enable maximum Buildx provenance attestation.");
}
if (!text.includes("sbom: true") && !text.includes("--sbom=true")) {
  failures.push("Production container builds must enable SBOM attestation.");
}
if (!text.includes('docker buildx imagetools inspect --raw "$image" > release/container-index.json') || !text.includes('node scripts/check-container-attestations.mjs release/container-index.json')) {
  failures.push("Production release must verify published OCI attestation manifests in the immutable image index.");
}
if (!text.includes('release/container-index.json') || !text.includes('release/deploy/*.json')) {
  failures.push("Container index attestation evidence must be covered by SHA256SUMS before publication.");
}
if (!text.includes('image="ghcr.io/${GITHUB_REPOSITORY_OWNER}/klar-app:${GITHUB_REF_NAME}"') || !text.includes('docker buildx imagetools inspect "$image" > release/container-tag-inspect.txt') || !text.includes('node scripts/write-container-tag-binding.mjs')) {
  failures.push("Production release must bind the semver registry tag to the exact immutable image digest.");
}
if (!text.includes('release/container-tag-inspect.txt') || !text.includes('release/container-tag-binding.json')) {
  failures.push("Container tag-to-digest evidence must be archived with the release.");
}
if (!text.includes('node scripts/write-sbom-identity.mjs') || !text.includes('release/sbom-build-identity.json')) {
  failures.push("Production release must bind the supplemental CycloneDX SBOM to the exact commit and immutable image digest.");
}
if (!text.includes('release/sbom-build-identity.json >> release/SHA256SUMS') && !/sha256sum[^\n]*release\/sbom-build-identity\.json[^\n]*>> release\/SHA256SUMS/.test(text) && !/find release -type f.*sha256sum.*release\/SHA256SUMS/s.test(text)) {
  failures.push("SBOM build identity must be covered by SHA256SUMS before publication.");
}
if (!identityText.includes("gitRevParse('HEAD')") || !identityText.includes("refs/tags/${refName}^{commit}") || !identityText.includes("headSha !== sha") || !identityText.includes("tagSha !== sha")) {
  failures.push("Release identity must fail closed unless checked-out HEAD and the exact release tag both resolve to GITHUB_SHA.");
}
if (!text.includes('node scripts/write-release-identity.mjs')) {
  failures.push("Release identity verification script must run in the production release before publication.");
}

const ciGateBlock = text.split('      - name: Verify exact-commit CI\n')[1]?.split('\n      - ')[0] ?? '';
if (!ciGateBlock.includes('run: node scripts/check-release-ci.mjs') || /\n\s+if:/.test(ciGateBlock) ||
    !ciGateBlock.includes('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}') ||
    !text.includes('      actions: read') ||
    text.indexOf('run: node scripts/check-release-ci.mjs') > text.indexOf('bun ci')) {
  failures.push('Release must unconditionally verify exact-commit CI with read-only Actions access before dependency installation.');
}
if (text.includes('bun install --lockfile-only') || !text.includes('git diff --exit-code -- package.json bun.lock')) {
  failures.push('Release must preserve the committed application dependency graph.');
}
const ciText = fs.readFileSync(path.join(workflowDir, 'ci.yml'), 'utf8');
if (!ciText.includes('run: node --test scripts/release-ci-check.mjs')) failures.push('CI must execute release-policy regression tests.');

if (failures.length) {
  console.error("Production release workflow check FAILED:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log("Production release workflow check PASS: tag-only trigger, immutable action pins, and repository-scoped immutable image verification are enforced.");

