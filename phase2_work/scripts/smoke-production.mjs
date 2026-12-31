import { spawn } from 'node:child_process';
import { log as logInfo } from 'node:console';
import { createServer } from 'node:net';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Production smoke test requires isolated emulators');
}

function getAvailableLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function assertNonHtmlResponse(res, body, label) {
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  assert.ok(!contentType.includes('text/html'), `${label} must not return text/html`);
  assert.ok(!body.includes('id="root"'), `${label} must never return SPA index.html`);
}

const port = await getAvailableLoopbackPort();
const baseUrl = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['dist/server.cjs'], {
  env: { ...process.env, NODE_ENV: 'production', VITE_EMULATOR: 'false', PORT: String(port) },
  stdio: 'inherit',
});

try {
  const deadline = Date.now() + 20_000;
  let ready = false;
  let lastReadyError = null;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      ready = (await globalThis.fetch(`${baseUrl}/api/ready`)).status === 200;
    } catch (err) {
      lastReadyError = err instanceof Error ? err.message : String(err);
    }
    if (ready) break;
    await delay(200);
  }
  assert(ready, `Built server must start and become ready${lastReadyError ? ` (last readiness error: ${lastReadyError})` : ''}`);

  // Existing SPA smoke checks: /, /profile
  for (const spaPath of ['/', '/profile']) {
    const res = await globalThis.fetch(`${baseUrl}${spaPath}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /html/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  }

  // Protected namespace /api: synthetic nonexistent paths must never fall through to SPA HTML
  for (const method of ['GET', 'HEAD']) {
    const unauthApiRes = await globalThis.fetch(`${baseUrl}/api/__smoke_nonexistent__`, { method });
    const unauthApiBody = await unauthApiRes.text();
    assert.equal(unauthApiRes.status, 401, `${method} /api/__smoke_nonexistent__ must fail closed at auth gate`);
    assert.match(unauthApiRes.headers.get('content-type') ?? '', /application\/json/i);
    assertNonHtmlResponse(unauthApiRes, unauthApiBody, `${method} /api/__smoke_nonexistent__`);
    if (method === 'GET') {
      assert.equal(JSON.parse(unauthApiBody).error, 'Unauthorized: Missing or invalid token');
    } else {
      assert.equal(unauthApiBody, '');
    }

    const nonCanonApiRes = await globalThis.fetch(`${baseUrl}/api/__SMOKE_NONEXISTENT__`, { method });
    const nonCanonApiBody = await nonCanonApiRes.text();
    assert.equal(nonCanonApiRes.status, 404, `${method} /api/__SMOKE_NONEXISTENT__ must terminate at early 404 barrier`);
    assert.match(nonCanonApiRes.headers.get('content-type') ?? '', /application\/json/i);
    assertNonHtmlResponse(nonCanonApiRes, nonCanonApiBody, `${method} /api/__SMOKE_NONEXISTENT__`);
    if (method === 'GET') {
      assert.equal(JSON.parse(nonCanonApiBody).error, 'Unknown API endpoint');
    } else {
      assert.equal(nonCanonApiBody, '');
    }
  }

  // Protected namespace /internal: synthetic nonexistent paths must terminate at 404 JSON barrier
  for (const internalPath of ['/internal/__smoke_nonexistent__', '/internal/__smoke_nonexistent__/nested']) {
    for (const method of ['GET', 'HEAD']) {
      const res = await globalThis.fetch(`${baseUrl}${internalPath}`, { method });
      const body = await res.text();
      assert.equal(res.status, 404, `${method} ${internalPath} must return 404`);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/i);
      assert.match(res.headers.get('x-robots-tag') ?? '', /noindex/i);
      assertNonHtmlResponse(res, body, `${method} ${internalPath}`);
      if (method === 'GET') {
        assert.equal(JSON.parse(body).error, 'Unknown internal endpoint');
      } else {
        assert.equal(body, '');
      }
    }
  }

  // Protected namespace /vertraege: GET & HEAD contract index (server-rendered, accessible, JS-free)
  const vertraegeGet = await globalThis.fetch(`${baseUrl}/vertraege`, { method: 'GET' });
  const vertraegeGetBody = await vertraegeGet.text();
  assert.equal(vertraegeGet.status, 200);
  assert.match(vertraegeGet.headers.get('content-type') ?? '', /text\/html/i);
  assert.match(vertraegeGet.headers.get('cache-control') ?? '', /no-store/i);
  assert.equal(vertraegeGet.headers.get('referrer-policy'), 'no-referrer');
  assert.match(vertraegeGet.headers.get('x-robots-tag') ?? '', /noindex/i);
  assert.ok(vertraegeGetBody.includes('<!doctype html>'), 'GET /vertraege must return HTML document');
  assert.ok(vertraegeGetBody.includes('<main><h1>'), 'GET /vertraege must include accessible main/h1 landmark');
  assert.ok(vertraegeGetBody.includes('<nav aria-label="'), 'GET /vertraege must include language nav landmark');
  assert.ok(vertraegeGetBody.includes('href="/vertraege/kuendigen?lang=de"'));
  assert.ok(vertraegeGetBody.includes('href="/vertraege/widerrufen?lang=de"'));
  assert.ok(!vertraegeGetBody.toLowerCase().includes('<script'), 'GET /vertraege must remain JavaScript-free');
  assert.ok(!vertraegeGetBody.includes('id="root"'), 'GET /vertraege must not serve SPA index.html');

  const vertraegeHead = await globalThis.fetch(`${baseUrl}/vertraege`, { method: 'HEAD' });
  const vertraegeHeadBody = await vertraegeHead.text();
  assert.equal(vertraegeHead.status, 200);
  assert.match(vertraegeHead.headers.get('content-type') ?? '', /text\/html/i);
  assert.match(vertraegeHead.headers.get('cache-control') ?? '', /no-store/i);
  assert.equal(vertraegeHead.headers.get('referrer-policy'), 'no-referrer');
  assert.match(vertraegeHead.headers.get('x-robots-tag') ?? '', /noindex/i);
  assert.equal(vertraegeHeadBody, '', 'HEAD /vertraege must return an empty response body');

  // Protected namespace /vertraege: synthetic nonexistent single-segment & nested paths never fall through to SPA HTML
  for (const method of ['GET', 'HEAD']) {
    const singleRes = await globalThis.fetch(`${baseUrl}/vertraege/__smoke_nonexistent__`, { method });
    const singleBody = await singleRes.text();
    assert.equal(singleRes.status, 404, `${method} /vertraege/__smoke_nonexistent__ must return 404`);
    assert.match(singleRes.headers.get('cache-control') ?? '', /no-store/i);
    assert.match(singleRes.headers.get('x-robots-tag') ?? '', /noindex/i);
    assertNonHtmlResponse(singleRes, singleBody, `${method} /vertraege/__smoke_nonexistent__`);
    if (method === 'HEAD') {
      assert.equal(singleBody, '');
    }

    const nestedRes = await globalThis.fetch(`${baseUrl}/vertraege/__smoke_nonexistent__/nested`, { method });
    const nestedBody = await nestedRes.text();
    assert.equal(nestedRes.status, 404, `${method} /vertraege/__smoke_nonexistent__/nested must return 404`);
    assert.match(nestedRes.headers.get('content-type') ?? '', /application\/json/i);
    assert.match(nestedRes.headers.get('cache-control') ?? '', /no-store/i);
    assert.match(nestedRes.headers.get('x-robots-tag') ?? '', /noindex/i);
    assertNonHtmlResponse(nestedRes, nestedBody, `${method} /vertraege/__smoke_nonexistent__/nested`);
    if (method === 'GET') {
      assert.equal(JSON.parse(nestedBody).error, 'Unknown contract endpoint');
    } else {
      assert.equal(nestedBody, '');
    }
  }
} finally {
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
  if (child.exitCode === null) await new Promise((resolve) => child.once('exit', resolve));
  clearTimeout(timer);
  assert.equal(child.signalCode, null, 'Built server must stop without forced termination');
  assert.equal(child.exitCode, 0, 'Built server must shut down successfully');
}

logInfo('Production smoke passed: startup, readiness, SPA routes, protected namespace isolation, /vertraege index, CSP, no-store and graceful shutdown.');
