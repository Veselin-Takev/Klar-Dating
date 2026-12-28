import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWorkflowToolchain } from './toolchainPinPolicy.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const workflowDir = path.join(repoRoot, '.github', 'workflows');
const failures = [];
const expectedNode = '22.23.3';
const workflows = fs.readdirSync(workflowDir)
  .filter(name => /\.ya?ml$/.test(name))
  
  .map(name => path.join(workflowDir, name))
  .sort();
if (workflows.length === 0) {
  console.error('CI toolchain pin gate FAILED: no GitHub Actions workflows found.');
  process.exit(1);
}

for (const file of workflows) {
  if (!fs.existsSync(file)) {
    failures.push(`${file} is missing from the supported workflow surface.`);
    continue;
  }
  failures.push(...checkWorkflowToolchain(fs.readFileSync(file, 'utf8'), file, expectedNode));
}

const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'phase2_work', 'package.json'), 'utf8'));
if (packageJson.engines?.node !== '>=22.23.3') {
  failures.push(`package.json engines.node must remain >=${expectedNode}.`);
}

if (failures.length) {
  console.error(`CI toolchain pin gate FAILED (${failures.length}):`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
process.stdout.write(`CI toolchain pin gate PASS: supported GitHub workflows pin Node ${expectedNode} and Bun 1.5.0.\n`);
