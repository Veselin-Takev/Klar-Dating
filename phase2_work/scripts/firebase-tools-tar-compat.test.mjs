import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const requireFromProject = createRequire(import.meta.url);
const firebaseToolsEntry = requireFromProject.resolve('firebase-tools');
const requireFromFirebaseTools = createRequire(firebaseToolsEntry);
const tarManifest = requireFromFirebaseTools('tar/package.json');
const tar = requireFromFirebaseTools('tar');

test('Firebase CLI resolves patched tar 8.1.7 and preserves archive API compatibility', async () => {
  assert.equal(tarManifest.version, '8.1.7');
  assert.equal(typeof tar.create, 'function');
  assert.equal(typeof tar.listSync, 'function');
  assert.equal(typeof tar.x, 'function');

  const tempRoot = await mkdtemp(path.join(tmpdir(), 'klar-firebase-tar-'));
  const sourceDir = path.join(tempRoot, 'source');
  const extractDir = path.join(tempRoot, 'extract');
  const payload = 'Klar Firebase CLI tar compatibility check\n';

  try {
    await mkdir(sourceDir);
    await mkdir(extractDir);
    await writeFile(path.join(sourceDir, 'probe.txt'), payload, 'utf8');

    const archive = path.join(tempRoot, 'probe.tar.gz');
    await tar.create(
      { gzip: true, file: archive, cwd: sourceDir, portable: true },
      ['probe.txt'],
    );

    const entries = [];
    // tar v8 removed the v7 sync flag; use its explicit synchronous command.
    tar.listSync({
      file: archive,
      onEntry: (entry) => entries.push(entry.path),
    });
    assert.deepEqual(entries, ['probe.txt']);

    await tar.x({ file: archive, cwd: extractDir });

    assert.equal(await readFile(path.join(extractDir, 'probe.txt'), 'utf8'), payload);
  } finally {
    await rm(tempRoot, { recursive: true });
  }
});
