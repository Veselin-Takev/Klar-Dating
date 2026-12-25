import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from 'node:console';
import process from 'node:process';

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'use']);
const ADMIN_PREFIX = '/api/admin';
const PURGE_PATH = '/api/admin/purge-verification-storage';
const HOLD_PATH = '/api/admin/verification-deletion/hold';

function isIdentifierCharacter(value) {
  return typeof value === 'string' && /[A-Za-z0-9_$]/.test(value);
}

function skipStringOrComment(source, index) {
  const current = source[index];
  const next = source[index + 1];

  if (current === "'" || current === '"' || current === String.fromCharCode(96)) {
    let cursor = index + 1;
    while (cursor < source.length) {
      if (source[cursor] === '\\') {
        cursor += 2;
        continue;
      }
      if (source[cursor] === current) return cursor + 1;
      cursor += 1;
    }
    return source.length;
  }

  if (current === '/' && next === '/') {
    const newline = source.indexOf('\n', index + 2);
    return newline < 0 ? source.length : newline + 1;
  }

  if (current === '/' && next === '*') {
    const close = source.indexOf('*/', index + 2);
    return close < 0 ? source.length : close + 2;
  }

  return index;
}

function skipTrivia(source, index) {
  let cursor = index;
  while (cursor < source.length) {
    if (/\s/.test(source[cursor])) {
      cursor += 1;
      continue;
    }
    const skipped = skipStringOrComment(source, cursor);
    if (skipped !== cursor && source[cursor] === '/'
      && (source[cursor + 1] === '/' || source[cursor + 1] === '*')) {
      cursor = skipped;
      continue;
    }
    break;
  }
  return cursor;
}

function readStaticString(expression) {
  const value = expression.trim();
  if (value.length < 2) return null;
  const quote = value[0];
  if ((quote !== "'" && quote !== '"') || value[value.length - 1] !== quote) return null;

  let escaped = false;
  for (let index = 1; index < value.length - 1; index += 1) {
    const character = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === '\\') {
      escaped = true;
      continue;
    }
    if (character === quote) return null;
  }
  return value.slice(1, -1);
}

function findClosingParen(source, openingIndex) {
  let depth = 1;
  for (let index = openingIndex + 1; index < source.length; index += 1) {
    const skipped = skipStringOrComment(source, index);
    if (skipped !== index) {
      index = skipped - 1;
      continue;
    }
    if (source[index] === '(') depth += 1;
    if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitArguments(source, openingIndex, closingIndex) {
  if (closingIndex < 0) return [];
  const argumentsList = [];
  let start = openingIndex + 1;
  let parentheses = 0;
  let brackets = 0;
  let braces = 0;

  for (let index = start; index < closingIndex; index += 1) {
    const skipped = skipStringOrComment(source, index);
    if (skipped !== index) {
      index = skipped - 1;
      continue;
    }

    const character = source[index];
    if (character === '(') parentheses += 1;
    else if (character === ')') parentheses -= 1;
    else if (character === '[') brackets += 1;
    else if (character === ']') brackets -= 1;
    else if (character === '{') braces += 1;
    else if (character === '}') braces -= 1;
    else if (character === ',' && parentheses === 0 && brackets === 0 && braces === 0) {
      argumentsList.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }

  const last = source.slice(start, closingIndex).trim();
  if (last || argumentsList.length > 0) argumentsList.push(last);
  return argumentsList;
}

function lineAt(source, index) {
  return source.slice(0, Math.max(0, index)).split('\n').length;
}

function findCallSites(source, receiver) {
  const calls = [];
  for (let index = 0; index < source.length;) {
    const skipped = skipStringOrComment(source, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }

    if (source.startsWith(receiver, index)
      && !isIdentifierCharacter(source[index - 1])
      && !isIdentifierCharacter(source[index + receiver.length])) {
      let cursor = skipTrivia(source, index + receiver.length);
      if (source[cursor] === '.') {
        cursor = skipTrivia(source, cursor + 1);
        const methodMatch = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(cursor));
        if (methodMatch && METHODS.has(methodMatch[0])) {
          const method = methodMatch[0];
          cursor = skipTrivia(source, cursor + method.length);
          if (source[cursor] === '(') {
            const closingIndex = findClosingParen(source, cursor);
            calls.push({
              receiver,
              method,
              index,
              line: lineAt(source, index),
              openingIndex: cursor,
              closingIndex,
              args: splitArguments(source, cursor, closingIndex),
            });
            index = cursor + 1;
            continue;
          }
        }
      }
    }
    index += 1;
  }
  return calls;
}

function isAdminPath(routePath) {
  return typeof routePath === 'string'
    && routePath.startsWith(ADMIN_PREFIX)
    && (routePath.length === ADMIN_PREFIX.length
      || routePath[ADMIN_PREFIX.length] === '/'
      || routePath[ADMIN_PREFIX.length] === '*');
}

function hasDirectAuthorization(call) {
  const middleware = call.args.slice(1);
  const hasAuth = middleware.some(argument => /^requireAuth\b/.test(argument.trim()));
  const hasRole = middleware.some(argument => /^requireRole\s*\(/.test(argument.trim()));
  return hasAuth && hasRole;
}

function routeLineFor(source, token) {
  const index = source.indexOf(token);
  return index < 0 ? 1 : lineAt(source, index);
}

function inspectPublicAllowlist(serverSource, add) {
  const match = /const\s+OEFFENTLICH\s*=\s*new\s+Set\s*\(\s*\[([\s\S]*?)\]\s*\)/.exec(serverSource);
  if (!match) {
    add('server.ts: OEFFENTLICH allowlist is missing or no longer statically readable');
    return { valid: false, entries: [] };
  }

  const entries = [...match[1].matchAll(/(['"])(.*?)\1/g)].map(item => item[2]);
  const allowlistLine = lineAt(serverSource, match.index);
  let valid = true;

  if (entries.filter(entry => entry === PURGE_PATH).length !== 1) {
    add('server.ts:' + allowlistLine + ': OEFFENTLICH must contain exactly the single reviewed purge path exception');
    valid = false;
  }

  for (const entry of entries) {
    if (entry.startsWith(ADMIN_PREFIX) && entry !== PURGE_PATH) {
      add('server.ts:' + allowlistLine + ': broad or additional /api/admin public allowlist entry is forbidden: ' + entry);
      valid = false;
    }
  }

  if (entries.includes(HOLD_PATH)) {
    add('server.ts:' + allowlistLine + ': verification deletion hold must not be in OEFFENTLICH');
    valid = false;
  }

  return { valid, entries, index: match.index };
}

function inspectPurgeException(serverSource, complianceSource, appCalls, add) {
  let valid = true;
  const fail = (source, token, message, file) => {
    add(file + ':' + routeLineFor(source, token) + ': ' + message);
    valid = false;
  };

  const purgeMounts = appCalls.filter(call => call.method === 'use'
    && readStaticString(call.args[0] ?? '') === ADMIN_PREFIX
    && call.args.slice(1).some(argument => /createVerificationStoragePurgeRouter\s*\(/.test(argument)));
  if (purgeMounts.length !== 1) {
    fail(serverSource, 'createVerificationStoragePurgeRouter', 'exactly one /api/admin purge router mount is required', 'server.ts');
  }

  const rawBodyMounts = appCalls.filter(call => call.method === 'use'
    && readStaticString(call.args[0] ?? '') === PURGE_PATH
    && call.args.slice(1).some(argument => /\bexpress\.raw\s*\(/.test(argument)));
  if (rawBodyMounts.length !== 1) {
    fail(serverSource, PURGE_PATH, 'the exact purge path must have one express.raw pre-parser mount', 'server.ts');
  }

  const jsonParserIndex = serverSource.indexOf('app.use(express.json(');
  if (rawBodyMounts.length === 1 && (jsonParserIndex < 0 || rawBodyMounts[0].index > jsonParserIndex)) {
    fail(serverSource, PURGE_PATH, 'raw purge bytes must be captured before the global JSON parser', 'server.ts');
  }

  const apiLimiter = appCalls.find(call => call.method === 'use'
    && readStaticString(call.args[0] ?? '') === '/api/'
    && call.args.slice(1).some(argument => /\bapiLimiter\b/.test(argument)));
  if (!apiLimiter || (purgeMounts.length === 1 && apiLimiter.index > purgeMounts[0].index)) {
    fail(serverSource, 'app.use("/api/", apiLimiter)', 'purge endpoint must remain behind the global /api rate limiter', 'server.ts');
  }

  const routerCalls = findCallSites(complianceSource, 'router');
  const purgeRouteCalls = routerCalls.filter(call => call.method === 'post'
    && readStaticString(call.args[0] ?? '') === '/purge-verification-storage');
  if (routerCalls.length !== 1 || purgeRouteCalls.length !== 1
    || !/\bexpress\.raw\s*\(/.test(purgeRouteCalls[0]?.args[1] ?? '')) {
    fail(complianceSource, "router.post('/purge-verification-storage'", 'purge router must expose only the single raw-body POST entry point', 'src/server/routes/complianceStorage.ts');
  }

  const helperPresent = complianceSource.includes('export function validComplianceRequest(')
    && complianceSource.includes('export function complianceSignature(')
    && complianceSource.includes("createHmac('sha256'")
    && complianceSource.includes('timingSafeEqual(supplied, expectedBytes)');
  if (!helperPresent) {
    fail(complianceSource, 'validComplianceRequest', 'the reviewed SHA-256 HMAC and timing-safe verification helper is missing or weakened', 'src/server/routes/complianceStorage.ts');
  }

  const hmacLine = complianceSource.split(/\r?\n/).find(line => line.includes('!validComplianceRequest(body,'));
  const hmacCallPresent = !!hmacLine
    && hmacLine.includes("req.get('X-Klar-Compliance-Timestamp')")
    && hmacLine.includes("req.get('X-Klar-Compliance-Signature')")
    && hmacLine.includes('process.env.COMPLIANCE_JOB_SECRET')
    && hmacLine.includes('return res.sendStatus(401);');
  if (!hmacCallPresent) {
    fail(complianceSource, 'validComplianceRequest', 'the purge handler must reject requests without the exact timestamp/signature HMAC proof', 'src/server/routes/complianceStorage.ts');
  }

  const interlockStart = complianceSource.indexOf("if (process.env.NODE_ENV === 'production' || !deps.getBucket)");
  const interlockBlock = interlockStart < 0 ? '' : complianceSource.slice(interlockStart, interlockStart + 420);
  const interlockPresent = interlockStart >= 0
    && interlockBlock.includes("return res.status(503).json({ code: 'verification_storage_purge_p0_fencing_unverified' });");
  if (!interlockPresent) {
    fail(complianceSource, "process.env.NODE_ENV === 'production'", 'the production purge hard-stop must return the P0-fencing 503 response', 'src/server/routes/complianceStorage.ts');
  }

  const hmacIndex = hmacLine ? complianceSource.indexOf(hmacLine) : -1;
  const dbIndex = complianceSource.indexOf('const db = deps.getDb();', Math.max(interlockStart, 0));
  const purgeRoute = purgeRouteCalls[0];
  const routeStart = purgeRoute?.index ?? -1;
  const routeEnd = purgeRoute?.closingIndex ?? -1;
  const anchorsInsideRoute = routeStart >= 0 && routeEnd > routeStart
    && hmacIndex > routeStart && interlockStart > hmacIndex
    && dbIndex > interlockStart && dbIndex < routeEnd;
  if (hmacIndex < 0 || interlockStart < 0 || dbIndex < 0
    || hmacIndex >= interlockStart || interlockStart >= dbIndex || !anchorsInsideRoute) {
    fail(complianceSource, 'validComplianceRequest', 'HMAC verification and the production 503 interlock must both precede Firestore access inside the exact purge POST handler', 'src/server/routes/complianceStorage.ts');
  }

  return valid && purgeMounts.length === 1 && rawBodyMounts.length === 1
    && routerCalls.length === 1 && purgeRouteCalls.length === 1
    && helperPresent && hmacCallPresent && interlockPresent;
}

function inspectHoldException(serverSource, holdSource, appCalls, allowlist, add) {
  let valid = true;
  const fail = (source, token, message, file) => {
    add(file + ':' + routeLineFor(source, token) + ': ' + message);
    valid = false;
  };

  const holdMounts = appCalls.filter(call => call.method === 'use'
    && readStaticString(call.args[0] ?? '') === ADMIN_PREFIX
    && call.args.slice(1).some(argument => /createVerificationDeletionHoldRouter\s*\(/.test(argument)));
  if (holdMounts.length !== 1) {
    fail(serverSource, 'createVerificationDeletionHoldRouter', 'exactly one /api/admin hold router mount is required', 'server.ts');
  }

  const routerCalls = findCallSites(holdSource, 'router');
  const holdRouteCalls = routerCalls.filter(call => call.method === 'post'
    && readStaticString(call.args[0] ?? '') === '/verification-deletion/hold');
  if (routerCalls.length !== 1 || holdRouteCalls.length !== 1) {
    fail(holdSource, "router.post('/verification-deletion/hold'", 'hold router must expose only the reviewed POST handler', 'src/server/routes/verificationDeletionHold.ts');
  }

  const definitionIndex = holdSource.indexOf('async function authorizeHoldField(');
  const authorizationCall = 'await authorizeHoldField(req, res, selectedField)';
  const authorizationIndex = holdSource.indexOf(authorizationCall);
  const holdRoute = holdRouteCalls[0];
  const routeStart = holdRoute?.openingIndex ?? -1;
  const routeEnd = holdRoute?.closingIndex ?? -1;
  const handlerPrefix = routeStart >= 0 && authorizationIndex > routeStart
    ? holdSource.slice(routeStart + 1, authorizationIndex) : '';
  const prematureIo = /\\b(?:deps\\.(?:getDb|getBucket)|readVerificationDeletionFence|file\\.(?:getMetadata|setMetadata)|bucket\\.file|beginVerificationDeletionHold|confirmVerificationDeletionHold|getFirestore|getStorage)\\s*\\(/.test(handlerPrefix);
  const dbIndex = authorizationIndex < 0 ? -1 : holdSource.indexOf('const db = deps.getDb();', authorizationIndex);
  const bucketIndex = authorizationIndex < 0 ? -1 : holdSource.indexOf('deps.getBucket(', authorizationIndex);
  const metadataIndex = authorizationIndex < 0 ? -1 : holdSource.indexOf('file.getMetadata()', authorizationIndex);
  const authMatrixPresent = holdSource.includes('return authorizeFreshRole(req, res, roles);')
    && holdSource.includes('if (roles.length === 0)')
    && holdSource.includes('verification_deletion_hold_field_internal_only');
  const authorizationInsideRoute = routeStart >= 0 && routeEnd > routeStart
    && authorizationIndex > routeStart && authorizationIndex < routeEnd;
  if (definitionIndex < 0 || authorizationIndex < 0 || !authMatrixPresent || !authorizationInsideRoute) {
    fail(holdSource, 'authorizeHoldField', 'async field-specific authorization and the internal-only deny branch are mandatory inside the hold POST handler', 'src/server/routes/verificationDeletionHold.ts');
  }
  if (prematureIo) {
    fail(holdSource, authorizationCall, 'Firestore/GCS access must not occur before hold field authorization', 'src/server/routes/verificationDeletionHold.ts');
  }
  if (authorizationIndex < 0 || dbIndex < 0 || dbIndex < authorizationIndex
    || (bucketIndex >= 0 && bucketIndex < authorizationIndex)
    || (metadataIndex >= 0 && metadataIndex < authorizationIndex)) {
    fail(holdSource, authorizationCall, 'hold authorization must complete before any Firestore or GCS access', 'src/server/routes/verificationDeletionHold.ts');
  }

  const holdMount = holdMounts[0];
  const globalApiGatePresent = !!holdMount && appCalls.some(call => call.method === 'use'
    && readStaticString(call.args[0] ?? '') === '/api'
    && call.index < holdMount.index
    && call.args.slice(1).some(argument => argument.includes('OEFFENTLICH.has'))
    && call.args.slice(1).some(argument => /return\s+requireAuth\s*\(\s*req\s*,\s*res\s*,\s*next\s*\)/.test(argument)));
  if (!globalApiGatePresent) {
    fail(serverSource, "app.use('/api'", 'hold router must remain behind the global /api requireAuth boundary', 'server.ts');
  }

  if (!allowlist.valid || allowlist.entries.includes(HOLD_PATH)
    || allowlist.entries.some(entry => entry.startsWith(ADMIN_PREFIX) && entry !== PURGE_PATH)) {
    fail(serverSource, 'const OEFFENTLICH = new Set(', 'hold router must remain absent from the exact-path public allowlist', 'server.ts');
  }

  return valid && holdMounts.length === 1 && routerCalls.length === 1
    && holdRouteCalls.length === 1 && definitionIndex >= 0 && authorizationIndex >= 0
    && dbIndex > authorizationIndex && globalApiGatePresent && allowlist.valid;
}

export function inspectAdminRouteBoundaries(sources) {
  const violations = [];
  const add = message => {
    if (!violations.includes(message)) violations.push(message);
  };

  const serverSource = sources.serverSource;
  const complianceSource = sources.complianceStorageSource;
  const holdSource = sources.verificationDeletionHoldSource;

  if (typeof serverSource !== 'string') add('server.ts: source was not supplied to the boundary scanner');
  if (typeof complianceSource !== 'string') add('src/server/routes/complianceStorage.ts: source was not supplied to the boundary scanner');
  if (typeof holdSource !== 'string') add('src/server/routes/verificationDeletionHold.ts: source was not supplied to the boundary scanner');
  if (typeof serverSource !== 'string' || typeof complianceSource !== 'string' || typeof holdSource !== 'string') return violations;

  const appCalls = findCallSites(serverSource, 'app');
  const allowlist = inspectPublicAllowlist(serverSource, add);
  const purgeValid = inspectPurgeException(serverSource, complianceSource, appCalls, add);
  const holdValid = inspectHoldException(serverSource, holdSource, appCalls, allowlist, add);

  for (const call of appCalls) {
    if (call.closingIndex < 0) {
      add('server.ts:' + call.line + ': unterminated app.' + call.method + ' call');
      continue;
    }

    const firstArgument = call.args[0] ?? '';
    const routePath = readStaticString(firstArgument);
    if (routePath === null) {
      const firstText = firstArgument.trim();
      const looksQuoted = firstText[0] === "'" || firstText[0] === '"' || firstText[0] === String.fromCharCode(96);
      const noPathMiddleware = call.method === 'use' && call.args.length === 1
        && firstText.length > 0 && !looksQuoted && !firstText.includes('/api/admin');
      if (!noPathMiddleware && (call.method !== 'use' || call.args.length > 1 || looksQuoted)) {
        add('server.ts:' + call.line + ': non-literal app.' + call.method + ' path cannot be proven outside /api/admin');
      }
      continue;
    }

    if (!isAdminPath(routePath)) continue;

    const isRawPurgeParser = call.method === 'use' && routePath === PURGE_PATH
      && call.args.slice(1).some(argument => /\bexpress\.raw\s*\(/.test(argument));
    if (isRawPurgeParser) {
      if (!purgeValid) add('server.ts:' + call.line + ': public purge pre-parser is not backed by the verified HMAC/503 exception');
      continue;
    }

    const isPurgeRouter = call.method === 'use' && routePath === ADMIN_PREFIX
      && call.args.slice(1).some(argument => /createVerificationStoragePurgeRouter\s*\(/.test(argument));
    if (isPurgeRouter) {
      if (!purgeValid || !allowlist.valid) add('server.ts:' + call.line + ': purge router exception failed its exact HMAC, rate-limit, allowlist or production-interlock checks');
      continue;
    }

    const isHoldRouter = call.method === 'use' && routePath === ADMIN_PREFIX
      && call.args.slice(1).some(argument => /createVerificationDeletionHoldRouter\s*\(/.test(argument));
    if (isHoldRouter) {
      if (!holdValid) add('server.ts:' + call.line + ': hold router exception failed its fresh-claim, auth-order or non-public-allowlist checks');
      continue;
    }

    if (!hasDirectAuthorization(call)) {
      add('server.ts:' + call.line + ': app.' + call.method + ' ' + routePath + ' lacks explicit requireAuth and requireRole middleware');
    }
  }

  return violations;
}

export function runAdminRouteBoundaryCheck(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const sources = {
    serverSource: readFileSync(path.join(root, 'server.ts'), 'utf8'),
    complianceStorageSource: readFileSync(path.join(root, 'src/server/routes/complianceStorage.ts'), 'utf8'),
    verificationDeletionHoldSource: readFileSync(path.join(root, 'src/server/routes/verificationDeletionHold.ts'), 'utf8'),
  };
  const violations = inspectAdminRouteBoundaries(sources);
  assert.deepEqual(violations, [], violations.join('\n'));
  const inspectedCalls = findCallSites(sources.serverSource, 'app').length;
  return { inspectedCalls, violations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const result = runAdminRouteBoundaryCheck();
  log('Admin route boundary: PASS (' + result.inspectedCalls + ' Express app call sites inspected)');
}
