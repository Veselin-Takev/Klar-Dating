/**
 * AST Static Security Gate: AI Consent, Mandatory Safety AI Legal Gate,
 * Express 5 Strict Sub-Router Configuration, Early Path-Hygiene Control Flow,
 * 3-Namespace Fallback Isolation, and Dynamic Route Parity
 * (FIND-01, FIND-02, CR-01, CR-02, CR-03, CR-04D, RR-03, RR-05, F4-ADV-01..05)
 *
 * Uses the TypeScript Compiler API AST (never naive regex comment-stripping
 * or source-text regex corpus pre-filtering).
 * Fails closed on:
 * - Missing/unreadable required core files or `src/server/` directory in CLI audit mode
 * - TypeScript parse errors in any audited file
 * - Dead-branch guards (`if (false && ...)`, `if (0)`, `if (!true)`) or comments
 * - Guards hidden in unused functions
 * - Any Express Router() (including aliased imports, uninitialized-then-assigned
 *   routers, local `baueApp()` routers, and `express['Router']()`) missing
 *   `{ caseSensitive: true, strict: true }`
 * - Unsupported IIFE / object-method / class-method Router factories, comma/conditional
 *   receivers, object/array router containers, reassigned router aliases, computed
 *   bracket method dispatch (incl. `m-search` and dynamic keys), spread arguments,
 *   and dynamic/RegExp/array/unsupported Express 5 paths
 * - Missing terminal 404 barriers for `/api`, `/internal`, or `/vertraege` before
 *   Vite/static/SPA catch-all fallback, or missing defense-in-depth guard inside
 *   `app.get('/{*path}', ...)`
 * - Dynamic route parameter / wildcard drift across mounted routers AND inline
 *   `server.ts` routes, with strict 4-way separation of `endpointRoutes`,
 *   `nestedRouterMounts`, `middlewareMounts`, and `globalCatchAllRoutes`
 * - Deterministic resource-bound overflows and mount/helper cycles
 *
 * Honest scope boundary:
 * - Enforces an explicit structural AST contract over server.ts, aiBudget.ts,
 *   safetyService.ts, aiPassgenauigkeit.ts, routePolicy.ts, and EVERY non-test
 *   source file under `src/server/**`. It is NOT a whole-program interprocedural
 *   semantic or runtime verifier.
 */
import { error as logError, log as logInfo } from 'node:console';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

// Express 5 routing methods derived from Node's http.METHODS (35 methods) + `all`.
const EXPRESS_HTTP_METHODS = new Set([
  ...http.METHODS.map((m) => m.toLowerCase()),
  'all',
]);
const APP_KNOWN_METHODS = new Set([
  ...EXPRESS_HTTP_METHODS,
  'use',
  'route',
  'set',
  'enable',
  'disable',
  'enabled',
  'disabled',
  'engine',
  'param',
  'listen',
]);
const ROUTER_KNOWN_METHODS = new Set([
  ...EXPRESS_HTTP_METHODS,
  'use',
  'route',
  'param',
]);

const PROTECTED_NAMESPACES = ['/api', '/internal', '/vertraege'];

const MAX_CHAIN_DEPTH = 32;
const MAX_SCOPE_ALIAS_ITERATIONS = 32;
const MAX_HELPER_CALL_DEPTH = 4;
const MAX_MOUNT_DEPTH = 32;
const MAX_MOUNT_PROPAGATION_ITERATIONS = 24;
const MAX_PREFIXES_PER_DECL = 256;
const MAX_PATH_LENGTH = 512;
const MAX_PATH_TOKENS = 64;
const MAX_BRACE_NESTING = 1;
const MAX_ROUTE_STRING_EVAL_DEPTH = 32;

function parseStrict(fileName, source) {
  if (typeof source !== 'string') {
    return { sourceFile: null, error: `${fileName}: source must be a string` };
  }
  const kind = fileName.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : /\.(js|mjs|cjs)$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const diagnostics = sourceFile.parseDiagnostics ?? [];
  if (diagnostics.length > 0) {
    const msg = ts.flattenDiagnosticMessageText(diagnostics[0].messageText, ' ');
    return { sourceFile: null, error: `${fileName}: TypeScript parse error (fail-closed): ${msg}` };
  }
  return { sourceFile, error: null };
}

function unwrap(expr) {
  let cur = expr;
  while (cur) {
    if (
      ts.isParenthesizedExpression(cur)
      || ts.isAsExpression(cur)
      || ts.isNonNullExpression(cur)
      || ts.isTypeAssertionExpression(cur)
      || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(cur))
    ) {
      cur = cur.expression;
      continue;
    }
    break;
  }
  return cur;
}

export function evaluateStaticString(expr, depth = 0) {
  if (depth > MAX_ROUTE_STRING_EVAL_DEPTH) return { kind: 'overflow' };
  const target = unwrap(expr);
  if (!target) return { kind: 'dynamic' };
  if (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target)) {
    return { kind: 'string', value: target.text };
  }
  if (ts.isTemplateExpression(target)) {
    let out = target.head.text;
    for (const span of target.templateSpans) {
      const part = evaluateStaticString(span.expression, depth + 1);
      if (part.kind === 'overflow') return part;
      if (part.kind !== 'string') return { kind: 'dynamic' };
      out += part.value + span.literal.text;
    }
    return { kind: 'string', value: out };
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluateStaticString(target.left, depth + 1);
    if (left.kind === 'overflow') return left;
    const right = evaluateStaticString(target.right, depth + 1);
    if (right.kind === 'overflow') return right;
    if (left.kind === 'string' && right.kind === 'string') {
      return { kind: 'string', value: left.value + right.value };
    }
  }
  return { kind: 'dynamic' };
}

function staticString(expr, depth = 0) {
  const res = evaluateStaticString(expr, depth);
  return res.kind === 'string' ? res.value : null;
}

function walkAst(node, visitor) {
  if (!node) return;
  visitor(node);
  ts.forEachChild(node, (child) => walkAst(child, visitor));
}

function isStaticallyFalseCondition(expr) {
  const target = unwrap(expr);
  if (!target) return false;
  if (target.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (ts.isNumericLiteral(target) && Number(target.text) === 0) return true;
  if (ts.isPrefixUnaryExpression(target) && target.operator === ts.SyntaxKind.ExclamationToken) {
    const operand = unwrap(target.operand);
    if (operand && operand.kind === ts.SyntaxKind.TrueKeyword) return true;
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return isStaticallyFalseCondition(target.left) || isStaticallyFalseCondition(target.right);
  }
  return false;
}

function walkActiveCode(node, visitor, { enterCallbacks = true } = {}) {
  if (!node) return;
  if (ts.isIfStatement(node)) {
    if (isStaticallyFalseCondition(node.expression)) {
      if (node.elseStatement) walkActiveCode(node.elseStatement, visitor, { enterCallbacks });
      return;
    }
    visitor(node);
    walkActiveCode(node.expression, visitor, { enterCallbacks });
    walkActiveCode(node.thenStatement, visitor, { enterCallbacks });
    if (node.elseStatement) walkActiveCode(node.elseStatement, visitor, { enterCallbacks });
    return;
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
    return;
  }
  if (!enterCallbacks && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
    return;
  }
  visitor(node);
  ts.forEachChild(node, (child) => walkActiveCode(child, visitor, { enterCallbacks }));
}

function findTopLevelFunction(sourceFile, name) {
  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) return stmt;
  }
  return null;
}

function hasSkipConsentAst(sourceFile) {
  let found = false;
  walkAst(sourceFile, (node) => {
    if (found) return;
    if (ts.isIdentifier(node) && /skipconsent/i.test(node.text)) found = true;
    if (ts.isElementAccessExpression(node)) {
      const key = staticString(node.argumentExpression);
      if (key && /skipconsent/i.test(key)) found = true;
    }
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && /skipconsent/i.test(node.name.text)) {
      found = true;
    }
  });
  return found;
}

function isRouterOptionsStrict(callExpr) {
  if (callExpr.arguments.length < 1) return false;
  const arg = unwrap(callExpr.arguments[0]);
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false;
  let caseSensitiveTrue = false;
  let strictTrue = false;
  for (const prop of arg.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
    const val = unwrap(prop.initializer);
    if (name === 'caseSensitive' && val?.kind === ts.SyntaxKind.TrueKeyword) caseSensitiveTrue = true;
    if (name === 'strict' && val?.kind === ts.SyntaxKind.TrueKeyword) strictTrue = true;
  }
  return caseSensitiveTrue && strictTrue;
}

/**
 * Collects Express Router constructor aliases AND Express namespace aliases
 * (`import express from 'express'`, `import * as e from 'express'`,
 * `import e = require('express')`, `const e = require('express')`).
 */
function collectExpressAndRouterAliases(sourceFile) {
  const routerAliases = new Set(['Router']);
  const expressAliases = new Set(['express']);

  for (const stmt of sourceFile.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const modSpec = staticString(stmt.moduleSpecifier);
      if (modSpec !== 'express') continue;
      if (stmt.importClause?.name) expressAliases.add(stmt.importClause.name.text);
      const bindings = stmt.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        expressAliases.add(bindings.name.text);
      }
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          const orig = (el.propertyName ?? el.name).text;
          if (orig === 'Router') routerAliases.add(el.name.text);
        }
      }
    } else if (ts.isImportEqualsDeclaration(stmt) && ts.isExternalModuleReference(stmt.moduleReference)) {
      if (staticString(stmt.moduleReference.expression) === 'express') {
        expressAliases.add(stmt.name.text);
      }
    }
  }

  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const init = unwrap(node.initializer);
      if (
        init
        && ts.isCallExpression(init)
        && ts.isIdentifier(unwrap(init.expression))
        && unwrap(init.expression).text === 'require'
        && init.arguments.length >= 1
        && staticString(init.arguments[0]) === 'express'
      ) {
        if (ts.isIdentifier(node.name)) {
          expressAliases.add(node.name.text);
        } else if (ts.isObjectBindingPattern(node.name)) {
          for (const el of node.name.elements) {
            const orig = el.propertyName
              ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) ? el.propertyName.text : null)
              : (ts.isIdentifier(el.name) ? el.name.text : null);
            if (orig === 'Router' && ts.isIdentifier(el.name)) {
              routerAliases.add(el.name.text);
            }
          }
        }
      }
    }
  });

  return { routerAliases, expressAliases };
}

function isRouterCtorCall(node, routerAliases, expressAliases = new Set(['express'])) {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrap(node.expression);
  if (callee && ts.isIdentifier(callee) && routerAliases.has(callee.text)) return true;
  if (callee && ts.isPropertyAccessExpression(callee) && callee.name.text === 'Router') return true;
  // F4-ADV-03: Recognize static bracket `express['Router']()` / `express['Rou' + 'ter']()`
  if (callee && ts.isElementAccessExpression(callee)) {
    const key = staticString(callee.argumentExpression);
    const recv = unwrap(callee.expression);
    if (key === 'Router' && recv && ts.isIdentifier(recv) && expressAliases.has(recv.text)) {
      return true;
    }
  }
  return false;
}

function isComputedExpressCtorCall(node, expressAliases) {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrap(node.expression);
  if (!callee || !ts.isElementAccessExpression(callee)) return false;
  const recv = unwrap(callee.expression);
  if (!recv || !ts.isIdentifier(recv) || !expressAliases.has(recv.text)) return false;
  const key = staticString(callee.argumentExpression);
  return key === null;
}

function isExportedNode(node) {
  return Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function joinMountPath(mountPrefix, routePath) {
  const cleanPrefix = mountPrefix.endsWith('/') && mountPrefix.length > 1
    ? mountPrefix.slice(0, -1)
    : mountPrefix;
  if (routePath === '/' || routePath === '') return cleanPrefix;
  return `${cleanPrefix}${routePath.startsWith('/') ? routePath : '/' + routePath}`;
}

function prefixTouchesProtectedNamespace(prefix) {
  return PROTECTED_NAMESPACES.some((ns) => prefix === ns || prefix.startsWith(`${ns}/`));
}

/**
 * Self-contained bounded Express 5 / `path-to-regexp@8.4.2` path grammar classifier (Option B).
 * Never silently classifies an unrecognized Express 5 wildcard, optional brace group,
 * regex, or oversized path as a static literal.
 */
export function classifyExpress5Path(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return { kind: 'unsupported', reason: 'empty or non-string route path' };
  }
  if (rawPath.length > MAX_PATH_LENGTH) {
    return { kind: 'unsupported', reason: `route path length exceeded bound (${MAX_PATH_LENGTH})` };
  }
  if (!rawPath.startsWith('/')) {
    return { kind: 'unsupported', reason: `route path "${rawPath}" must start with "/"` };
  }

  let braceDepth = 0;
  let tokenCount = 0;
  let hasParams = false;
  let hasWildcard = false;
  let hasOptionalBraces = false;
  let firstSpecialIdx = rawPath.length;
  const identRe = /^[A-Za-z_$][A-Za-z0-9_$]*/;

  let i = 0;
  while (i < rawPath.length) {
    const ch = rawPath[i];
    if (ch === '\\' || ch === '(' || ch === ')' || ch === '?' || ch === '+' || ch === '[' || ch === ']') {
      return { kind: 'unsupported', reason: `unsupported regex/escape character "${ch}" in path "${rawPath}"` };
    }
    if (ch === '{') {
      braceDepth += 1;
      if (braceDepth > MAX_BRACE_NESTING) {
        return { kind: 'unsupported', reason: `brace nesting exceeded bound (${MAX_BRACE_NESTING}) in path "${rawPath}"` };
      }
      hasOptionalBraces = true;
      if (i < firstSpecialIdx) firstSpecialIdx = i;
      tokenCount += 1;
      i += 1;
    } else if (ch === '}') {
      if (braceDepth === 0) {
        return { kind: 'unsupported', reason: `unmatched "}" in path "${rawPath}"` };
      }
      braceDepth -= 1;
      tokenCount += 1;
      i += 1;
    } else if (ch === ':') {
      const m = identRe.exec(rawPath.slice(i + 1));
      if (!m) {
        return { kind: 'unsupported', reason: `invalid parameter name after ":" in path "${rawPath}"` };
      }
      hasParams = true;
      if (i < firstSpecialIdx) firstSpecialIdx = i;
      tokenCount += 1;
      i += 1 + m[0].length;
    } else if (ch === '*') {
      const m = identRe.exec(rawPath.slice(i + 1));
      if (!m) {
        return { kind: 'unsupported', reason: `bare or invalid wildcard "*" in Express 5 path "${rawPath}"` };
      }
      hasWildcard = true;
      if (i < firstSpecialIdx) firstSpecialIdx = i;
      tokenCount += 1;
      i += 1 + m[0].length;
    } else if (ch === '/') {
      tokenCount += 1;
      i += 1;
    } else {
      // Static literal run
      tokenCount += 1;
      while (i < rawPath.length && !'\\()?+[]{}:*/'.includes(rawPath[i])) {
        i += 1;
      }
    }

    if (tokenCount > MAX_PATH_TOKENS) {
      return { kind: 'unsupported', reason: `route path token count exceeded bound (${MAX_PATH_TOKENS})` };
    }
  }

  if (braceDepth !== 0) {
    return { kind: 'unsupported', reason: `unclosed "{" in path "${rawPath}"` };
  }

  let staticPrefix = rawPath.slice(0, firstSpecialIdx);
  if (staticPrefix.length > 1 && staticPrefix.endsWith('/')) {
    staticPrefix = staticPrefix.slice(0, -1);
  }
  if (staticPrefix === '') staticPrefix = '/';

  const isGlobalCatchAll = hasWildcard && staticPrefix === '/';
  const touchesProtectedNamespace = isGlobalCatchAll || prefixTouchesProtectedNamespace(staticPrefix);

  let kind = 'static';
  if (hasWildcard) kind = 'wildcard';
  else if (hasOptionalBraces) kind = 'optional_param';
  else if (hasParams) kind = 'param';

  return {
    kind,
    rawPath,
    staticPrefix,
    hasParams,
    hasWildcard,
    hasOptionalBraces,
    isGlobalCatchAll,
    touchesProtectedNamespace,
  };
}

function exprCallsFunction(expr, fnName) {
  let called = false;
  walkAst(expr, (node) => {
    if (called) return;
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      if (callee && ts.isIdentifier(callee) && callee.text === fnName) {
        called = true;
      }
    }
  });
  return called;
}

function activeBlockReturnsErrorStatus(blockNode, allowedStatuses = new Set([404, 403, 410])) {
  let matched = false;
  walkActiveCode(blockNode, (inner) => {
    if (matched) return;
    if (!ts.isCallExpression(inner) || !ts.isPropertyAccessExpression(inner.expression)) return;
    const mName = inner.expression.name.text;
    // `res.sendStatus(404)`
    if (mName === 'sendStatus' && inner.arguments.length === 1) {
      const arg = unwrap(inner.arguments[0]);
      if (arg && ts.isNumericLiteral(arg) && allowedStatuses.has(Number(arg.text))) {
        matched = true;
      }
      return;
    }
    // `res.status(404).json(...)` / `.send(...)` / `.end()`
    if ((mName === 'json' || mName === 'send' || mName === 'end')) {
      const recv = unwrap(inner.expression.expression);
      if (!recv || !ts.isCallExpression(recv) || !ts.isPropertyAccessExpression(recv.expression)) return;
      if (recv.expression.name.text !== 'status' || recv.arguments.length !== 1) return;
      const statusArg = unwrap(recv.arguments[0]);
      if (statusArg && ts.isNumericLiteral(statusArg) && allowedStatuses.has(Number(statusArg.text))) {
        matched = true;
      }
    }
  });
  return matched;
}

function activeBlockReturnsStatusJson(blockNode, expectedStatus, expectedCode = null) {
  let matched = false;
  walkActiveCode(blockNode, (inner) => {
    if (matched) return;
    if (!ts.isCallExpression(inner) || !ts.isPropertyAccessExpression(inner.expression)) return;
    if (inner.expression.name.text !== 'json' || inner.arguments.length < 1) return;
    const recv = unwrap(inner.expression.expression);
    if (!recv || !ts.isCallExpression(recv) || !ts.isPropertyAccessExpression(recv.expression)) return;
    if (recv.expression.name.text !== 'status' || recv.arguments.length !== 1) return;
    const statusArg = unwrap(recv.arguments[0]);
    if (!statusArg || !ts.isNumericLiteral(statusArg) || Number(statusArg.text) !== expectedStatus) return;
    if (expectedCode === null) {
      matched = true;
      return;
    }
    const bodyArg = unwrap(inner.arguments[0]);
    if (bodyArg && ts.isObjectLiteralExpression(bodyArg)) {
      const hasCode = bodyArg.properties.some((p) =>
        ts.isPropertyAssignment(p)
        && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
        && p.name.text === 'code'
        && staticString(p.initializer) === expectedCode);
      if (hasCode) matched = true;
    }
  });
  return matched;
}

/**
 * Verifies that an Express middleware callback is a terminal error barrier
 * (e.g. `(_req, res) => res.status(404).json(...)` or block returning 404/403/410
 * without calling `next()`).
 */
function isTerminalErrorBarrierCallback(fnNode) {
  const fn = unwrap(fnNode);
  if (!fn || (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn))) return false;
  const body = fn.body;
  if (!body) return false;
  let callsNext = false;
  walkActiveCode(body, (n) => {
    if (callsNext) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(unwrap(n.expression)) && unwrap(n.expression).text === 'next') {
      callsNext = true;
    }
  }, { enterCallbacks: false });
  if (callsNext) return false;
  return activeBlockReturnsErrorStatus(body, new Set([404, 403, 410]));
}

/**
 * Verifies Commit 2's defense-in-depth guard inside a global catch-all handler:
 * an active `if` calling `targetsProtectedNamespace(...)` that terminates with
 * HTTP 404/403/410 strictly before any `res.sendFile` / `res.send` / `res.json`.
 */
function hasActiveDefenseInDepthNamespaceGuard(fnNode, sourceFile) {
  const fn = unwrap(fnNode);
  if (!fn || (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) || !fn.body || !ts.isBlock(fn.body)) {
    return false;
  }
  let guardPos = -1;
  let firstSendPos = Number.POSITIVE_INFINITY;
  walkActiveCode(fn.body, (node) => {
    if (ts.isIfStatement(node) && !isStaticallyFalseCondition(node.expression)) {
      if (
        exprCallsFunction(node.expression, 'targetsProtectedNamespace')
        && activeBlockReturnsErrorStatus(node.thenStatement, new Set([404, 403, 410]))
      ) {
        const pos = node.getStart(sourceFile);
        if (guardPos < 0 || pos < guardPos) guardPos = pos;
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const m = node.expression.name.text;
      if (m === 'sendFile') {
        const pos = node.getStart(sourceFile);
        if (pos < firstSendPos) firstSendPos = pos;
      }
    }
  }, { enterCallbacks: false });

  return guardPos >= 0 && guardPos < firstSendPos;
}

function isValidEarlyPathHygieneCallback(fnNode) {
  if (!fnNode || (!ts.isArrowFunction(fnNode) && !ts.isFunctionExpression(fnNode))) return false;
  const body = fnNode.body;
  if (!body || !ts.isBlock(body)) return false;

  let hasNamespaceGate = false;
  let hasMalformed400 = false;
  let hasNonCanonical404 = false;

  walkActiveCode(body, (node) => {
    if (!ts.isIfStatement(node) || isStaticallyFalseCondition(node.expression)) return;
    if (
      exprCallsFunction(node.expression, 'targetsProtectedNamespace')
      || exprCallsFunction(node.expression, 'targetsApiNamespace')
    ) {
      hasNamespaceGate = true;
    }
    if (
      exprCallsFunction(node.expression, 'hasMalformedApiPath')
      && activeBlockReturnsStatusJson(node.thenStatement, 400, 'malformed_api_path')
    ) {
      hasMalformed400 = true;
    }
    if (
      exprCallsFunction(node.expression, 'hasTrailingSlashApiPath')
      && exprCallsFunction(node.expression, 'hasUppercaseStaticApiSegment')
      && exprCallsFunction(node.expression, 'hasCanonicalProtectedPrefix')
      && activeBlockReturnsStatusJson(node.thenStatement, 404)
    ) {
      hasNonCanonical404 = true;
    }
  }, { enterCallbacks: false });

  return hasNamespaceGate && hasMalformed400 && hasNonCanonical404;
}

function resolveRelativeImportPath(fromRelPath, modSpec, availablePaths) {
  if (!modSpec || (!modSpec.startsWith('./') && !modSpec.startsWith('../'))) return null;
  const baseDir = path.posix.dirname(fromRelPath.replaceAll('\\', '/'));
  const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, modSpec));
  if (availablePaths.has(joined)) return joined;
  for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']) {
    if (availablePaths.has(joined + ext)) return joined + ext;
  }
  return null;
}

function collectImportsInFile(relPath, sourceFile, availablePaths) {
  const importedSymbols = new Map();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    const modSpec = staticString(stmt.moduleSpecifier);
    const resolved = resolveRelativeImportPath(relPath, modSpec, availablePaths);
    if (!resolved) continue;
    const clause = stmt.importClause;
    if (clause?.name) {
      importedSymbols.set(clause.name.text, { relPath: resolved, exportedName: 'default' });
    }
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        const exportedName = (el.propertyName ?? el.name).text;
        const localName = el.name.text;
        importedSymbols.set(localName, { relPath: resolved, exportedName });
      }
    }
  }
  return importedSymbols;
}

function isRouterFactoryFunctionBody(bodyNode, routerAliases, expressAliases) {
  let createsRouter = false;
  walkAst(bodyNode, (node) => {
    if (createsRouter) return;
    if (isRouterCtorCall(node, routerAliases, expressAliases)) createsRouter = true;
  });
  return createsRouter;
}

function isInsideConditionalBranch(node, stopNode) {
  let cur = node?.parent;
  while (cur && cur !== stopNode) {
    if (
      ts.isIfStatement(cur)
      || ts.isConditionalExpression(cur)
      || ts.isSwitchStatement(cur)
      || ts.isForStatement(cur)
      || ts.isForInStatement(cur)
      || ts.isForOfStatement(cur)
      || ts.isWhileStatement(cur)
      || ts.isDoStatement(cur)
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

/**
 * Discovers router variables created in `scopeNode` — BOTH initialized
 * (`const r = Router(...)`) AND uninitialized-then-assigned (`let r; r = Router(...)`)
 * (F4-ADV-01). Fails closed on conditional or repeated Router() assignments to the same var.
 */
function collectRouterVarsInScope(scopeNode, routerAliases, expressAliases, relPath, ownerName, errors) {
  const declaredVars = new Set();
  const assignedRouterVars = new Map(); // varName -> count

  const visit = (n) => {
    if (!n) return;
    if (
      n !== scopeNode
      && (
        ts.isFunctionDeclaration(n)
        || ts.isFunctionExpression(n)
        || ts.isArrowFunction(n)
        || ts.isMethodDeclaration(n)
        || ts.isClassDeclaration(n)
        || ts.isClassExpression(n)
      )
    ) {
      return;
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      declaredVars.add(n.name.text);
      if (n.initializer && isRouterCtorCall(unwrap(n.initializer), routerAliases, expressAliases)) {
        const count = (assignedRouterVars.get(n.name.text) ?? 0) + 1;
        assignedRouterVars.set(n.name.text, count);
        if (isInsideConditionalBranch(n, scopeNode)) {
          errors.push(`${relPath} (${ownerName}): conditional Router() declaration for "${n.name.text}" fails closed`);
        }
      }
    } else if (
      ts.isBinaryExpression(n)
      && (
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        || n.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken
        || n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
        || n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken
      )
    ) {
      const lhs = unwrap(n.left);
      const rhs = unwrap(n.right);
      if (lhs && ts.isIdentifier(lhs) && rhs && isRouterCtorCall(rhs, routerAliases, expressAliases)) {
        const count = (assignedRouterVars.get(lhs.text) ?? 0) + 1;
        assignedRouterVars.set(lhs.text, count);
        if (isInsideConditionalBranch(n, scopeNode)) {
          errors.push(`${relPath} (${ownerName}): ambiguous/conditional Router() assignment to "${lhs.text}" fails closed`);
        } else if (count > 1) {
          errors.push(`${relPath} (${ownerName}): multiple Router() assignments to "${lhs.text}" fail closed`);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(scopeNode);

  return new Set(assignedRouterVars.keys());
}

/**
 * Unwinds chained Express router/app method calls back to the canonical root router/app.
 * Rejects comma/conditional obfuscated receivers (F4-ADV-03) and unknown chained methods.
 */
function resolveRouterChainRoot(expr, routerAliasToRoot, routeBuilderMap, knownMethods = ROUTER_KNOWN_METHODS, depth = 0) {
  if (depth > MAX_CHAIN_DEPTH) return { kind: 'overflow', rootVar: null };
  const target = unwrap(expr);
  if (!target) return null;

  // F4-ADV-03: Detect obfuscated comma/conditional receivers referencing tracked app/router
  if (
    ts.isConditionalExpression(target)
    || (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.CommaToken)
  ) {
    const embedded = findEmbeddedTrackedRouterId(target, routerAliasToRoot, routeBuilderMap);
    if (embedded) {
      return { kind: 'obfuscated_receiver', rootVar: embedded };
    }
    return null;
  }

  if (ts.isIdentifier(target)) {
    if (routerAliasToRoot.has(target.text)) {
      return { kind: 'router', rootVar: routerAliasToRoot.get(target.text) };
    }
    if (routeBuilderMap.has(target.text)) {
      const rb = routeBuilderMap.get(target.text);
      return { kind: 'route_builder', rootVar: rb.rootVar, pathExpr: rb.pathExpr };
    }
    return null;
  }

  if (ts.isCallExpression(target) && ts.isPropertyAccessExpression(target.expression)) {
    const methodName = target.expression.name.text;
    const inner = resolveRouterChainRoot(target.expression.expression, routerAliasToRoot, routeBuilderMap, knownMethods, depth + 1);
    if (!inner) return null;
    if (inner.kind === 'overflow' || inner.kind === 'unknown_chain' || inner.kind === 'obfuscated_receiver') return inner;
    if (inner.kind === 'router') {
      if (methodName === 'route') {
        return {
          kind: 'route_builder',
          rootVar: inner.rootVar,
          pathExpr: target.arguments.length >= 1 ? target.arguments[0] : null,
        };
      }
      if (knownMethods.has(methodName)) {
        return { kind: 'router', rootVar: inner.rootVar };
      }
      return { kind: 'unknown_chain', rootVar: inner.rootVar, methodName };
    }
    if (inner.kind === 'route_builder') {
      if (EXPRESS_HTTP_METHODS.has(methodName)) {
        return { kind: 'route_builder', rootVar: inner.rootVar, pathExpr: inner.pathExpr };
      }
      return { kind: 'unknown_chain', rootVar: inner.rootVar, methodName };
    }
  }
  return null;
}

function collectHelperFunctionsFromStatements(relPath, statements, {
  sourceFile,
  routerAliases,
  expressAliases,
  importedSymbols,
  localFactoryNames,
  includeExportedNames = false,
}) {
  const localHelpers = new Map();
  const exportHelpers = new Map();

  for (const stmt of statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      const name = stmt.name.text;
      const exportedNames = new Set();
      if (includeExportedNames && isExportedNode(stmt)) {
        const isDefault = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
        if (isDefault) exportedNames.add('default');
        exportedNames.add(name);
      }
      const rec = {
        key: `${relPath}::${name}@${stmt.pos}`,
        relPath,
        name,
        params: stmt.parameters,
        bodyNode: stmt.body,
        exportedNames,
        sourceFile,
        routerAliases,
        expressAliases,
        importedSymbols,
        localFactoryNames,
      };
      localHelpers.set(name, rec);
      for (const exp of exportedNames) exportHelpers.set(`${relPath}::${exp}`, rec);
    }

    if (ts.isVariableStatement(stmt)) {
      const exported = includeExportedNames && isExportedNode(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = unwrap(decl.initializer);
        if (!init || (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) || !init.body) continue;
        const name = decl.name.text;
        const exportedNames = new Set(exported ? [name] : []);
        const rec = {
          key: `${relPath}::${name}@${decl.pos}`,
          relPath,
          name,
          params: init.parameters,
          bodyNode: init.body,
          exportedNames,
          sourceFile,
          routerAliases,
          expressAliases,
          importedSymbols,
          localFactoryNames,
        };
        localHelpers.set(name, rec);
        for (const exp of exportedNames) exportHelpers.set(`${relPath}::${exp}`, rec);
      }
    }

    if (includeExportedNames && ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        const localName = (el.propertyName ?? el.name).text;
        const exportedName = el.name.text;
        if (localHelpers.has(localName)) {
          const rec = localHelpers.get(localName);
          rec.exportedNames.add(exportedName);
          exportHelpers.set(`${relPath}::${exportedName}`, rec);
        }
      }
    }

    if (includeExportedNames && ts.isExportAssignment(stmt)) {
      const expr = unwrap(stmt.expression);
      if (expr && ts.isIdentifier(expr) && localHelpers.has(expr.text)) {
        const rec = localHelpers.get(expr.text);
        rec.exportedNames.add('default');
        exportHelpers.set(`${relPath}::default`, rec);
      }
    }
  }

  return { localHelpers, exportHelpers };
}

function findEmbeddedTrackedRouterId(expr, routerAliasToRoot, routeBuilderMap) {
  let found = null;
  const walkExpr = (node) => {
    if (!node || found) return;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      const p = node.parent;
      if (p && ts.isPropertyAssignment(p) && p.name === node) return;
      if (p && ts.isPropertyAccessExpression(p) && p.name === node) return;
      if (routerAliasToRoot.has(node.text) || routeBuilderMap.has(node.text)) {
        found = node.text;
        return;
      }
    }
    ts.forEachChild(node, walkExpr);
  };
  walkExpr(expr);
  return found;
}

/**
 * Propagates local aliases of router/app variables and `router.route(...)` builders
 * within `scopeNode`. Fails closed on:
 * - Bounded iteration overflow (`MAX_SCOPE_ALIAS_ITERATIONS`)
 * - Reassigned/ambiguous aliases (`let r = routerA; r = routerB;` — F4-ADV-05)
 */
function buildScopeRouterAliases(scopeNode, rootRouterVars, knownMethods = ROUTER_KNOWN_METHODS, relPath = '', ownerName = '', errors = null) {
  const routerAliasToRoot = new Map();
  const routeBuilderMap = new Map();
  const reassignedErrors = new Set();
  for (const v of rootRouterVars) {
    routerAliasToRoot.set(v, v);
  }

  let changed = true;
  let iter = 0;
  while (changed && iter < MAX_SCOPE_ALIAS_ITERATIONS) {
    changed = false;
    iter += 1;
    walkAst(scopeNode, (node) => {
      let targetName = null;
      let rhsExpr = null;
      let isReassignStmt = false;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        targetName = node.name.text;
        rhsExpr = node.initializer;
      } else if (
        ts.isBinaryExpression(node)
        && (
          node.operatorToken.kind === ts.SyntaxKind.EqualsToken
          || node.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken
          || node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
          || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken
        )
        && ts.isIdentifier(unwrap(node.left))
      ) {
        targetName = unwrap(node.left).text;
        rhsExpr = node.right;
        isReassignStmt = true;
      }
      if (!targetName || !rhsExpr) return;
      const resolved = resolveRouterChainRoot(rhsExpr, routerAliasToRoot, routeBuilderMap, knownMethods);
      if (!resolved) {
        // Reassigning an already-tracked alias to a non-tracked/unknown value is ambiguous
        if (isReassignStmt && (routerAliasToRoot.has(targetName) || routeBuilderMap.has(targetName)) && !rootRouterVars.has(targetName)) {
          reassignedErrors.add(`${relPath} (${ownerName}): reassigned/ambiguous Express router alias "${targetName}" fails closed`);
        }
        return;
      }
      if (resolved.kind === 'overflow') {
        const subject = knownMethods === APP_KNOWN_METHODS ? 'app' : 'router';
        reassignedErrors.add(`${relPath} (${ownerName}): chained ${subject} call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
      } else if (resolved.kind === 'unknown_chain') {
        const subject = knownMethods === APP_KNOWN_METHODS ? 'app' : 'router';
        reassignedErrors.add(`${relPath} (${ownerName}): unresolved chained ${subject} call fails closed`);
      } else if (resolved.kind === 'router') {
        if (!routerAliasToRoot.has(targetName)) {
          routerAliasToRoot.set(targetName, resolved.rootVar);
          changed = true;
        } else if (routerAliasToRoot.get(targetName) !== resolved.rootVar) {
          reassignedErrors.add(`${relPath} (${ownerName}): reassigned/ambiguous Express router alias "${targetName}" fails closed`);
        }
      } else if (resolved.kind === 'route_builder') {
        if (!routeBuilderMap.has(targetName)) {
          routeBuilderMap.set(targetName, { rootVar: resolved.rootVar, pathExpr: resolved.pathExpr });
          changed = true;
        } else if (routeBuilderMap.get(targetName).rootVar !== resolved.rootVar) {
          reassignedErrors.add(`${relPath} (${ownerName}): reassigned/ambiguous Express route builder "${targetName}" fails closed`);
        }
      }
    });
  }

  if (errors) {
    for (const msg of reassignedErrors) errors.push(msg);
  }
  return { routerAliasToRoot, routeBuilderMap, capped: changed };
}

function hasSpreadArgument(callNode) {
  return Boolean(callNode.arguments?.some((arg) => ts.isSpreadElement(arg)));
}

/**
 * Checks whether an `app.use(arg0, ...)` or `router.use(arg0, ...)` first argument
 * looks like a non-static path specification (RegExp, array, string concat, template,
 * or string-initialized identifier) rather than a middleware function.
 */
function inspectMiddlewareMountPath(args, scopeNode) {
  if (args.length < 2) return { hasPath: false, rawPath: null, dynamicPathError: null };
  const arg0 = unwrap(args[0]);
  if (!arg0) return { hasPath: false, rawPath: null, dynamicPathError: null };

  const argEval = evaluateStaticString(arg0);
  if (argEval.kind === 'overflow') {
    return {
      hasPath: true,
      rawPath: null,
      dynamicPathError: `static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`,
    };
  }
  if (argEval.kind === 'string') {
    return { hasPath: true, rawPath: argEval.value, dynamicPathError: null };
  }
  if (ts.isRegularExpressionLiteral(arg0)) {
    return { hasPath: true, rawPath: null, dynamicPathError: 'RegExp middleware mount path fails closed' };
  }
  if (ts.isArrayLiteralExpression(arg0)) {
    return { hasPath: true, rawPath: null, dynamicPathError: 'array middleware mount path fails closed' };
  }
  if (ts.isNewExpression(arg0) && ts.isIdentifier(unwrap(arg0.expression)) && unwrap(arg0.expression).text === 'RegExp') {
    return { hasPath: true, rawPath: null, dynamicPathError: 'RegExp middleware mount path fails closed' };
  }
  if (ts.isTemplateExpression(arg0) || (ts.isBinaryExpression(arg0) && arg0.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
    return { hasPath: true, rawPath: null, dynamicPathError: 'dynamic middleware mount path fails closed' };
  }
  if (ts.isIdentifier(arg0) && scopeNode) {
    let looksLikeStringPath = false;
    let initOverflow = false;
    walkAst(scopeNode, (n) => {
      if (looksLikeStringPath || initOverflow) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === arg0.text && n.initializer) {
        const init = unwrap(n.initializer);
        if (init) {
          const initEval = evaluateStaticString(init);
          if (initEval.kind === 'overflow') {
            initOverflow = true;
          } else if (initEval.kind === 'string' || ts.isTemplateExpression(init) || ts.isRegularExpressionLiteral(init) || ts.isArrayLiteralExpression(init)) {
            looksLikeStringPath = true;
          }
        }
      }
    });
    if (initOverflow) {
      return {
        hasPath: true,
        rawPath: null,
        dynamicPathError: `static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`,
      };
    }
    if (looksLikeStringPath) {
      return { hasPath: true, rawPath: null, dynamicPathError: `dynamic variable middleware mount path "${arg0.text}" fails closed` };
    }
  }
  return { hasPath: false, rawPath: null, dynamicPathError: null };
}

/**
 * Extracts endpoint routes, middleware mounts, and nested `router.use(...)` mounts
 * for all local router variables created within `scopeNode`.
 */
function extractRouterGraphFromScope({
  relPath,
  ownerName,
  scopeNode,
  rootRouterVars,
  routerAliases,
  expressAliases = new Set(['express']),
  localFactoryNames,
  importedSymbols,
  errors,
  localHelpersByName = new Map(),
  helperByExportKey = new Map(),
  helperDepth = 0,
  visitedHelpers = new Set(),
  returnPerVar = false,
  knownMountReceivers = new Set(),
  knownMethods = ROUTER_KNOWN_METHODS,
}) {
  const routesByVar = new Map();
  const middlewareMountsByVar = new Map();
  const nestedByVar = new Map();
  for (const v of rootRouterVars) {
    routesByVar.set(v, []);
    middlewareMountsByVar.set(v, []);
    nestedByVar.set(v, []);
  }

  const effectiveLocalHelpers = new Map(localHelpersByName);
  if (scopeNode && ts.isBlock(scopeNode)) {
    const scoped = collectHelperFunctionsFromStatements(relPath, scopeNode.statements, {
      sourceFile: scopeNode.getSourceFile?.() ?? null,
      routerAliases,
      expressAliases,
      importedSymbols,
      localFactoryNames,
      includeExportedNames: false,
    });
    for (const [k, v] of scoped.localHelpers.entries()) {
      v.localHelpersByName = effectiveLocalHelpers;
      effectiveLocalHelpers.set(k, v);
    }
  }

  const { routerAliasToRoot, routeBuilderMap, capped } = buildScopeRouterAliases(
    scopeNode,
    rootRouterVars,
    knownMethods,
    relPath,
    ownerName,
    errors,
  );
  if (capped) {
    errors.push(`${relPath} (${ownerName}): router alias propagation exceeded bounded iteration limit (${MAX_SCOPE_ALIAS_ITERATIONS}) and failed closed`);
  }
  const nestedLocalTargets = new Set();

  walkAst(scopeNode, (node) => {
    // F4-ADV-03: Reject storing tracked router/route-builder inside object/array containers or property assignments
    if (ts.isPropertyAssignment(node)) {
      const val = unwrap(node.initializer);
      if (val && ts.isIdentifier(val) && (routerAliasToRoot.has(val.text) || routeBuilderMap.has(val.text))) {
        errors.push(`${relPath} (${ownerName}): storing Express router "${val.text}" in object container fails closed`);
      }
    } else if (ts.isShorthandPropertyAssignment(node)) {
      if (routerAliasToRoot.has(node.name.text) || routeBuilderMap.has(node.name.text)) {
        errors.push(`${relPath} (${ownerName}): storing Express router "${node.name.text}" in object container fails closed`);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const el of node.elements) {
        if (ts.isOmittedExpression(el)) continue;
        const val = unwrap(ts.isSpreadElement(el) ? el.expression : el);
        if (val && ts.isIdentifier(val) && (routerAliasToRoot.has(val.text) || routeBuilderMap.has(val.text))) {
          errors.push(`${relPath} (${ownerName}): storing Express router "${val.text}" in array container fails closed`);
        }
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const lhs = unwrap(node.left);
      const rhs = unwrap(node.right);
      if (
        lhs
        && (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs))
        && rhs
        && ts.isIdentifier(rhs)
        && (routerAliasToRoot.has(rhs.text) || routeBuilderMap.has(rhs.text))
      ) {
        errors.push(`${relPath} (${ownerName}): storing Express router "${rhs.text}" in property assignment fails closed`);
      }
    }

    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return;

    let isTrackedRouterUseCall = false;
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'use'
      && knownMountReceivers.size > 0
    ) {
      const recvExpr = unwrap(node.expression.expression);
      if (recvExpr && ts.isIdentifier(recvExpr) && knownMountReceivers.has(recvExpr.text)) {
        isTrackedRouterUseCall = true;
      } else if (recvExpr && ts.isCallExpression(recvExpr)) {
        const chainRecv = resolveRouterChainRoot(
          recvExpr,
          new Map([...knownMountReceivers].map((n) => [n, n])),
          new Map(),
          APP_KNOWN_METHODS,
        );
        if (chainRecv && chainRecv.kind === 'router') {
          isTrackedRouterUseCall = true;
        }
      }
    }

    if (ts.isCallExpression(node)) {
      // Fail closed on computed/bracket method dispatch: `router['m-search'](...)`, `router['post'](...)`, `router[m](...)`
      if (ts.isElementAccessExpression(node.expression)) {
        const recvInfo = resolveRouterChainRoot(node.expression.expression, routerAliasToRoot, routeBuilderMap, knownMethods);
        if (recvInfo) {
          if (recvInfo.kind === 'overflow') {
            errors.push(`${relPath} (${ownerName}): chained router call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
          } else {
            errors.push(`${relPath} (${ownerName}): computed/bracket method dispatch on Express router fails closed`);
          }
        }
        return;
      }

      if (ts.isPropertyAccessExpression(node.expression)) {
        const recvInfo = resolveRouterChainRoot(node.expression.expression, routerAliasToRoot, routeBuilderMap, knownMethods);
        if (recvInfo) {
          if (recvInfo.kind === 'obfuscated_receiver') {
            errors.push(`${relPath} (${ownerName}): obfuscated comma/conditional Express receiver "${recvInfo.rootVar}" fails closed`);
            return;
          }
          if (recvInfo.kind === 'overflow') {
            errors.push(`${relPath} (${ownerName}): chained router call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
            return;
          }
          if (recvInfo.kind === 'unknown_chain') {
            errors.push(`${relPath} (${ownerName}): unresolved chained router call fails closed`);
            return;
          }

          const rootVar = recvInfo.rootVar;
          const method = node.expression.name.text;

          if (recvInfo.kind === 'route_builder') {
            if (!EXPRESS_HTTP_METHODS.has(method)) {
              errors.push(`${relPath} (${ownerName}): unresolved chained router.route() method "${method}" fails closed`);
            } else if (hasSpreadArgument(node)) {
              errors.push(`${relPath} (${ownerName}): spread arguments in Express router.route().${method}() fail closed`);
            }
            return;
          }

          if (!knownMethods.has(method)) {
            errors.push(`${relPath} (${ownerName}): unknown Express router method "${method}" fails closed`);
            return;
          }

          if (method === 'route') {
            if (hasSpreadArgument(node)) {
              errors.push(`${relPath} (${ownerName}): spread arguments in Express router.route() fail closed`);
              return;
            }
            const routePathEval = node.arguments.length >= 1 ? evaluateStaticString(node.arguments[0]) : { kind: 'dynamic' };
            if (routePathEval.kind === 'overflow') {
              errors.push(`${relPath} (${ownerName}): static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
              return;
            }
            if (routePathEval.kind !== 'string') {
              errors.push(`${relPath} (${ownerName}): dynamic/non-literal route path fails closed on route parity`);
              return;
            }
            const routePath = routePathEval.value;
            const classified = classifyExpress5Path(routePath);
            if (classified.kind === 'unsupported') {
              errors.push(`${relPath} (${ownerName}): unsupported Express 5 route path "${routePath}" (${classified.reason}) fails closed`);
              return;
            }
            routesByVar.get(rootVar).push(routePath);
            return;
          }

          if (EXPRESS_HTTP_METHODS.has(method)) {
            if (hasSpreadArgument(node)) {
              errors.push(`${relPath} (${ownerName}): spread arguments in Express router.${method}() fail closed`);
              return;
            }
            if (node.arguments.length >= 1) {
              const routePathEval = evaluateStaticString(node.arguments[0]);
              if (routePathEval.kind === 'overflow') {
                errors.push(`${relPath} (${ownerName}): static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
                return;
              }
              if (routePathEval.kind !== 'string') {
                errors.push(`${relPath} (${ownerName}): dynamic/non-literal route path fails closed on route parity`);
                return;
              }
              const routePath = routePathEval.value;
              const classified = classifyExpress5Path(routePath);
              if (classified.kind === 'unsupported') {
                errors.push(`${relPath} (${ownerName}): unsupported Express 5 route path "${routePath}" (${classified.reason}) fails closed`);
                return;
              }
              routesByVar.get(rootVar).push(routePath);
            }
            return;
          }

          if (method === 'use' && node.arguments.length >= 1) {
            isTrackedRouterUseCall = true;
            if (hasSpreadArgument(node)) {
              errors.push(`${relPath} (${ownerName}): spread arguments in Express router.use() fail closed`);
              return;
            }
            const args = node.arguments;
            const mountedChildren = [];
            for (let i = 0; i < args.length; i += 1) {
              const a = unwrap(args[i]);
              if (!a) continue;
              if (isRouterCtorCall(a, routerAliases, expressAliases)) {
                errors.push(`${relPath} (${ownerName}): inline anonymous child router in router.use() fails closed`);
                continue;
              }
              if (ts.isIdentifier(a)) {
                if (routeBuilderMap.has(a.text)) {
                  errors.push(`${relPath} (${ownerName}): passing Express route builder "${a.text}" to router.use() fails closed`);
                  continue;
                }
                const targetLocalRoot = routerAliasToRoot.get(a.text);
                if (targetLocalRoot) {
                  if (targetLocalRoot === rootVar) {
                    errors.push(`${relPath} (${ownerName}): cyclic local router mount detected ("${rootVar}" -> "${rootVar}") (fail-closed)`);
                    continue;
                  }
                  mountedChildren.push({ kind: 'local_var', name: targetLocalRoot, argIndex: i });
                } else if (importedSymbols.has(a.text)) {
                  mountedChildren.push({ kind: 'external', ...importedSymbols.get(a.text), localName: a.text, argIndex: i });
                }
              } else if (ts.isCallExpression(a)) {
                const callee = unwrap(a.expression);
                if (callee && ts.isIdentifier(callee)) {
                  if (localFactoryNames.has(callee.text)) {
                    mountedChildren.push({ kind: 'local_factory', name: callee.text, argIndex: i });
                  } else if (importedSymbols.has(callee.text)) {
                    mountedChildren.push({ kind: 'external', ...importedSymbols.get(callee.text), localName: callee.text, argIndex: i });
                  }
                } else if (callee && (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee))) {
                  if (isRouterFactoryFunctionBody(callee.body, routerAliases, expressAliases)) {
                    errors.push(`${relPath} (${ownerName}): inline IIFE router factory in router.use() fails closed`);
                  }
                }
              }
            }

            if (mountedChildren.length > 0) {
              const prefixEval = evaluateStaticString(args[0]);
              if (prefixEval.kind === 'overflow') {
                errors.push(`${relPath} (${ownerName}): static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
              } else {
                const prefix = prefixEval.kind === 'string' ? prefixEval.value : null;
                const prefixClass = prefix !== null ? classifyExpress5Path(prefix) : null;
                for (const child of mountedChildren) {
                  if (child.argIndex === 0 || prefix === null || !prefix.startsWith('/') || !prefixClass || prefixClass.kind !== 'static') {
                    errors.push(`${relPath} (${ownerName}): nested router mount uses unresolved, dynamic, parameterized, or wildcard mount prefix (fail-closed)`);
                  } else {
                    nestedByVar.get(rootVar).push({ prefix, child });
                    if (child.kind === 'local_var') nestedLocalTargets.add(child.name);
                  }
                }
              }
            } else {
              // Pure middleware mount (distinct from nestedRouterMounts and endpointRoutes)
              const mwPath = inspectMiddlewareMountPath(args, scopeNode);
              if (mwPath.dynamicPathError) {
                errors.push(`${relPath} (${ownerName}): ${mwPath.dynamicPathError}`);
              } else if (mwPath.hasPath && mwPath.rawPath !== null) {
                const classified = classifyExpress5Path(mwPath.rawPath);
                if (classified.kind === 'unsupported') {
                  errors.push(`${relPath} (${ownerName}): unsupported Express 5 middleware mount path "${mwPath.rawPath}" (${classified.reason}) fails closed`);
                } else {
                  middlewareMountsByVar.get(rootVar).push(mwPath.rawPath);
                }
              }
            }
            return;
          }
        }
      }
    }

    // Helper-call router escape & bounded helper inspection
    if (!isTrackedRouterUseCall) {
      const callArgs = node.arguments ?? [];
      for (let i = 0; i < callArgs.length; i += 1) {
        const rawArg = callArgs[i];
        const arg = unwrap(rawArg);
        if (!arg) continue;
        if (ts.isIdentifier(arg)) {
          if (routeBuilderMap.has(arg.text)) {
            errors.push(`${relPath} (${ownerName}): passing Express route builder "${arg.text}" to unresolved helper call fails closed`);
            continue;
          }
          const argRootVar = routerAliasToRoot.get(arg.text);
          if (!argRootVar) continue;

          let resolvedHelper = null;
          if (ts.isCallExpression(node)) {
            const callee = unwrap(node.expression);
            if (callee && ts.isIdentifier(callee)) {
              if (effectiveLocalHelpers.has(callee.text)) {
                resolvedHelper = effectiveLocalHelpers.get(callee.text);
              } else if (importedSymbols.has(callee.text)) {
                const info = importedSymbols.get(callee.text);
                resolvedHelper = helperByExportKey.get(`${info.relPath}::${info.exportedName}`) ?? null;
              }
            }
          }

          if (!resolvedHelper) {
            errors.push(`${relPath} (${ownerName}): passing Express router "${arg.text}" to unresolved helper call fails closed`);
            continue;
          }
          if (visitedHelpers.has(resolvedHelper.key)) {
            errors.push(`${relPath} (${ownerName}): recursive router helper cycle detected ("${resolvedHelper.key}") (fail-closed)`);
            continue;
          }
          if (helperDepth >= MAX_HELPER_CALL_DEPTH) {
            errors.push(`${relPath} (${ownerName}): router helper call depth exceeded limit (${MAX_HELPER_CALL_DEPTH}) (fail-closed)`);
            continue;
          }
          const param = resolvedHelper.params[i];
          if (!param || param.dotDotDotToken || !ts.isIdentifier(param.name) || !resolvedHelper.bodyNode) {
            errors.push(`${relPath} (${ownerName}): passing Express router "${arg.text}" to helper "${resolvedHelper.name}" with unsupported parameter shape fails closed`);
            continue;
          }

          const nextVisited = new Set(visitedHelpers);
          nextVisited.add(resolvedHelper.key);
          const helperGraph = extractRouterGraphFromScope({
            relPath: resolvedHelper.relPath,
            ownerName: `${ownerName}->${resolvedHelper.name}`,
            scopeNode: resolvedHelper.bodyNode,
            rootRouterVars: new Set([param.name.text]),
            routerAliases: resolvedHelper.routerAliases,
            expressAliases: resolvedHelper.expressAliases ?? new Set(['express']),
            localFactoryNames: resolvedHelper.localFactoryNames,
            importedSymbols: resolvedHelper.importedSymbols,
            errors,
            localHelpersByName: resolvedHelper.localHelpersByName ?? new Map(),
            helperByExportKey,
            helperDepth: helperDepth + 1,
            visitedHelpers: nextVisited,
            knownMethods,
          });
          for (const r of helperGraph.routes) routesByVar.get(argRootVar).push(r);
          for (const mw of helperGraph.middlewareMounts) middlewareMountsByVar.get(argRootVar).push(mw);
          for (const em of helperGraph.externalMounts) nestedByVar.get(argRootVar).push(em);
        } else {
          const embeddedId = findEmbeddedTrackedRouterId(arg, routerAliasToRoot, routeBuilderMap);
          if (embeddedId) {
            errors.push(`${relPath} (${ownerName}): passing Express router "${embeddedId}" inside compound argument to unresolved helper call fails closed`);
          }
        }
      }
    }
  });

  // 3-color DFS cycle detection across all local router variables
  const localColor = new Map();
  const localStack = [];
  const blockedLocalEdgeKeys = new Set();
  const dfsLocal = (u) => {
    localColor.set(u, 1);
    localStack.push(u);
    const edges = nestedByVar.get(u) ?? [];
    for (let idx = 0; idx < edges.length; idx += 1) {
      const edge = edges[idx];
      if (edge.child.kind !== 'local_var') continue;
      const v = edge.child.name;
      const c = localColor.get(v) ?? 0;
      if (c === 1) {
        const cycleStart = localStack.indexOf(v);
        const cyclePath = [...localStack.slice(cycleStart), v].join(' -> ');
        errors.push(`${relPath} (${ownerName}): cyclic local router mount detected (${cyclePath}) (fail-closed)`);
        blockedLocalEdgeKeys.add(`${u}::${idx}`);
      } else if (c === 0) {
        dfsLocal(v);
      }
    }
    localStack.pop();
    localColor.set(u, 2);
  };
  for (const v of rootRouterVars) {
    if ((localColor.get(v) ?? 0) === 0) dfsLocal(v);
  }

  if (returnPerVar) {
    return { routesByVar, middlewareMountsByVar, nestedByVar, routerAliasToRoot, routeBuilderMap };
  }

  const rootVars = [...rootRouterVars].filter((v) => !nestedLocalTargets.has(v));
  const resolvedRoutes = [];
  const resolvedMiddlewareMounts = [];
  const externalMounts = [];
  let localExpansionCount = 0;
  let localDepthExceeded = false;
  let localPrefixCapExceeded = false;

  const collectFromLocalVar = (varName, currentPrefix, depth, pathSeen) => {
    if (depth > MAX_MOUNT_DEPTH) {
      localDepthExceeded = true;
      return;
    }
    localExpansionCount += 1;
    if (localExpansionCount > MAX_PREFIXES_PER_DECL) {
      localPrefixCapExceeded = true;
      return;
    }
    for (const r of routesByVar.get(varName) ?? []) {
      resolvedRoutes.push(currentPrefix ? joinMountPath(currentPrefix, r) : r);
    }
    for (const mw of middlewareMountsByVar.get(varName) ?? []) {
      resolvedMiddlewareMounts.push(currentPrefix ? joinMountPath(currentPrefix, mw) : mw);
    }
    const edges = nestedByVar.get(varName) ?? [];
    for (let idx = 0; idx < edges.length; idx += 1) {
      const edge = edges[idx];
      if (edge.child.kind === 'local_var') {
        if (blockedLocalEdgeKeys.has(`${varName}::${idx}`) || pathSeen.has(edge.child.name)) continue;
        const nextPrefix = currentPrefix ? joinMountPath(currentPrefix, edge.prefix) : edge.prefix;
        const nextPath = new Set(pathSeen);
        nextPath.add(edge.child.name);
        collectFromLocalVar(edge.child.name, nextPrefix, depth + 1, nextPath);
      } else {
        const nextPrefix = currentPrefix ? joinMountPath(currentPrefix, edge.prefix) : edge.prefix;
        externalMounts.push({ prefix: nextPrefix, child: edge.child });
      }
    }
  };

  for (const rv of rootVars) {
    collectFromLocalVar(rv, '', 0, new Set([rv]));
  }
  if (localDepthExceeded) {
    errors.push(`${relPath} (${ownerName}): nested router mount depth exceeded limit (${MAX_MOUNT_DEPTH}) (fail-closed)`);
  }
  if (localPrefixCapExceeded) {
    errors.push(`${relPath} (${ownerName}): nested router mount prefix expansion exceeded limit (${MAX_PREFIXES_PER_DECL}) (fail-closed)`);
  }

  return { routes: resolvedRoutes, middlewareMounts: resolvedMiddlewareMounts, externalMounts };
}

function propagateNestedRouterMounts({
  declById,
  declByExportSymbolKey,
  mountsByDeclId,
  errors,
  recordUnresolved = true,
}) {
  const resolvedEdgesByDeclId = new Map();
  const reportedUnresolved = new Set();

  for (const decl of declById.values()) {
    const resolvedEdges = [];
    for (const edge of decl.externalMounts) {
      let targetDecl = null;
      if (edge.child.kind === 'local_factory') {
        targetDecl = declById.get(`${decl.relPath}::${edge.child.name}`) ?? null;
      } else if (edge.child.kind === 'local_decl_id') {
        targetDecl = declById.get(edge.child.id) ?? null;
      } else if (edge.child.kind === 'external') {
        targetDecl = declByExportSymbolKey.get(`${edge.child.relPath}::${edge.child.exportedName}`) ?? null;
      }
      if (!targetDecl) {
        if (recordUnresolved) {
          const msg = `${decl.relPath} (${decl.name}): nested child router target could not be resolved statically (fail-closed)`;
          if (!reportedUnresolved.has(msg)) {
            reportedUnresolved.add(msg);
            errors.push(msg);
          }
        }
        continue;
      }
      resolvedEdges.push({ prefix: edge.prefix, targetId: targetDecl.id, targetDecl });
    }
    resolvedEdgesByDeclId.set(decl.id, resolvedEdges);
  }

  const color = new Map();
  const stack = [];
  const blockedEdgeKeys = new Set();
  const dfsDecl = (uId) => {
    color.set(uId, 1);
    stack.push(uId);
    const edges = resolvedEdgesByDeclId.get(uId) ?? [];
    for (let idx = 0; idx < edges.length; idx += 1) {
      const vId = edges[idx].targetId;
      const c = color.get(vId) ?? 0;
      if (c === 1) {
        const declU = declById.get(uId);
        const cycleStart = stack.indexOf(vId);
        const cyclePath = [...stack.slice(cycleStart), vId].join(' -> ');
        errors.push(`${declU.relPath} (${declU.name}): cyclic nested router mount detected (${cyclePath}) (fail-closed)`);
        blockedEdgeKeys.add(`${uId}::${idx}`);
      } else if (c === 0) {
        dfsDecl(vId);
      }
    }
    stack.pop();
    color.set(uId, 2);
  };
  for (const id of declById.keys()) {
    if ((color.get(id) ?? 0) === 0) dfsDecl(id);
  }

  const prefixDepthByDeclId = new Map();
  for (const [id, prefixes] of mountsByDeclId.entries()) {
    const depthMap = new Map();
    for (const p of prefixes) depthMap.set(p, 0);
    prefixDepthByDeclId.set(id, depthMap);
  }

  const reportedDepthCaps = new Set();
  const reportedPrefixCaps = new Set();
  let changed = true;
  let iterations = 0;

  while (changed && iterations < MAX_MOUNT_PROPAGATION_ITERATIONS) {
    changed = false;
    iterations += 1;
    for (const decl of declById.values()) {
      const parentDepthMap = prefixDepthByDeclId.get(decl.id);
      if (!parentDepthMap || parentDepthMap.size === 0) continue;
      const edges = resolvedEdgesByDeclId.get(decl.id) ?? [];
      for (let idx = 0; idx < edges.length; idx += 1) {
        if (blockedEdgeKeys.has(`${decl.id}::${idx}`)) continue;
        const { prefix, targetId, targetDecl } = edges[idx];
        if (!mountsByDeclId.has(targetId)) mountsByDeclId.set(targetId, new Set());
        if (!prefixDepthByDeclId.has(targetId)) prefixDepthByDeclId.set(targetId, new Map());
        const targetSet = mountsByDeclId.get(targetId);
        const targetDepthMap = prefixDepthByDeclId.get(targetId);

        for (const [pp, depth] of parentDepthMap.entries()) {
          const nextDepth = depth + 1;
          if (nextDepth > MAX_MOUNT_DEPTH) {
            const msg = `${targetDecl.relPath} (${targetDecl.name}): nested router mount depth exceeded limit (${MAX_MOUNT_DEPTH}) (fail-closed)`;
            if (!reportedDepthCaps.has(msg)) {
              reportedDepthCaps.add(msg);
              errors.push(msg);
            }
            continue;
          }
          const combined = joinMountPath(pp, prefix);
          if (!targetSet.has(combined)) {
            if (targetSet.size >= MAX_PREFIXES_PER_DECL) {
              const msg = `${targetDecl.relPath} (${targetDecl.name}): nested router mount prefix expansion exceeded limit (${MAX_PREFIXES_PER_DECL}) (fail-closed)`;
              if (!reportedPrefixCaps.has(msg)) {
                reportedPrefixCaps.add(msg);
                errors.push(msg);
              }
              break;
            }
            targetSet.add(combined);
            targetDepthMap.set(combined, nextDepth);
            changed = true;
          } else if (nextDepth < (targetDepthMap.get(combined) ?? Number.POSITIVE_INFINITY)) {
            targetDepthMap.set(combined, nextDepth);
          }
        }
      }
    }
  }

  if (changed) {
    errors.push(`nested router mount propagation exceeded bounded iteration limit (${MAX_MOUNT_PROPAGATION_ITERATIONS}) and failed closed`);
  }
}

function inspectRouterDeclarationsInFile(
  relPath,
  sourceFile,
  availableRouterPaths,
  errors,
  {
    helperByExportKey = new Map(),
    localHelpersByName = new Map(),
    excludeFunctionNames = new Set(),
    skipRouterStrictAudit = false,
  } = {},
) {
  const { routerAliases, expressAliases } = collectExpressAndRouterAliases(sourceFile);
  const importedSymbols = collectImportsInFile(relPath, sourceFile, availableRouterPaths);

  // 1. Enforce strict Router({ caseSensitive: true, strict: true }) and fail closed on
  //    computed `express[dyn]()` and unsupported IIFE / object-method / class-method Router factories (F4-ADV-02 & F4-ADV-03).
  if (!skipRouterStrictAudit) {
    walkAst(sourceFile, (node) => {
      if (isComputedExpressCtorCall(node, expressAliases)) {
        errors.push(`${relPath}: computed bracket call on Express module fails closed`);
      }
      if (isRouterCtorCall(node, routerAliases, expressAliases)) {
        if (!isRouterOptionsStrict(node)) {
          errors.push(`${relPath}: Router() must explicitly pass { caseSensitive: true, strict: true }`);
        }
        // Reject Router() hidden inside object/class methods or IIFEs
        let cur = node.parent;
        while (cur && cur !== sourceFile) {
          if (ts.isMethodDeclaration(cur) || ts.isGetAccessorDeclaration(cur)) {
            errors.push(`${relPath}: unsupported object/class-method Router() factory fails closed`);
            break;
          }
          if (
            (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur))
            && cur.parent
            && (ts.isCallExpression(cur.parent) || (ts.isParenthesizedExpression(cur.parent) && cur.parent.parent && ts.isCallExpression(cur.parent.parent)))
          ) {
            const callParent = ts.isCallExpression(cur.parent) ? cur.parent : cur.parent.parent;
            if (unwrap(callParent.expression) === cur) {
              errors.push(`${relPath}: unsupported IIFE Router() factory fails closed`);
              break;
            }
          }
          if (ts.isFunctionDeclaration(cur) && cur.parent === sourceFile) break;
          cur = cur.parent;
        }
      }
    });
  }

  // 2. Collect top-level declarations (factories AND initialized or uninitialized-then-assigned Router() vars — F4-ADV-01)
  const declByLocalName = new Map();
  const anonymousDecls = [];
  const localFactoryNames = new Set();

  const topLevelAssignedRouterVars = collectRouterVarsInScope(
    sourceFile,
    routerAliases,
    expressAliases,
    relPath,
    'module',
    errors,
  );

  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.body && isRouterFactoryFunctionBody(stmt.body, routerAliases, expressAliases)) {
      const localName = stmt.name?.text ?? null;
      if (localName && excludeFunctionNames.has(localName)) continue;
      const isDefault = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
      const exportedNames = new Set();
      if (isExportedNode(stmt)) {
        if (isDefault) exportedNames.add('default');
        if (localName) exportedNames.add(localName);
      }
      const record = { kind: 'factory', localName, bodyNode: stmt.body, exportedNames };
      if (localName) {
        declByLocalName.set(localName, record);
        localFactoryNames.add(localName);
      } else {
        anonymousDecls.push(record);
      }
    }

    if (ts.isVariableStatement(stmt)) {
      const exported = isExportedNode(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const localName = decl.name.text;
        const init = decl.initializer ? unwrap(decl.initializer) : null;

        if (topLevelAssignedRouterVars.has(localName)) {
          const exportedNames = new Set(exported ? [localName] : []);
          declByLocalName.set(localName, { kind: 'var', localName, exportedNames });
        } else if (
          init
          && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
          && init.body
          && isRouterFactoryFunctionBody(init.body, routerAliases, expressAliases)
        ) {
          const exportedNames = new Set(exported ? [localName] : []);
          declByLocalName.set(localName, { kind: 'factory', localName, bodyNode: init.body, exportedNames });
          localFactoryNames.add(localName);
        }
      }
    }

    if (ts.isExportAssignment(stmt)) {
      const expr = unwrap(stmt.expression);
      if (expr && ts.isIdentifier(expr) && declByLocalName.has(expr.text)) {
        declByLocalName.get(expr.text).exportedNames.add('default');
      } else if (expr && isRouterCtorCall(expr, routerAliases, expressAliases)) {
        anonymousDecls.push({ kind: 'anon_var', localName: 'default', exportedNames: new Set(['default']) });
      } else if (
        expr
        && (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr))
        && expr.body
        && isRouterFactoryFunctionBody(expr.body, routerAliases, expressAliases)
      ) {
        anonymousDecls.push({ kind: 'factory', localName: 'default', bodyNode: expr.body, exportedNames: new Set(['default']) });
      }
    }

    if (ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        const localName = (el.propertyName ?? el.name).text;
        const exportedName = el.name.text;
        if (declByLocalName.has(localName)) {
          declByLocalName.get(localName).exportedNames.add(exportedName);
        }
      }
    }
  }

  const allTopLevelRouterVars = new Set(
    [...declByLocalName.values()].filter((d) => d.kind === 'var').map((d) => d.localName),
  );
  const fileHelpers = collectHelperFunctionsFromStatements(relPath, sourceFile.statements, {
    sourceFile,
    routerAliases,
    expressAliases,
    importedSymbols,
    localFactoryNames,
    includeExportedNames: false,
  }).localHelpers;
  const effectiveFileHelpers = new Map([...localHelpersByName, ...fileHelpers]);
  for (const rec of fileHelpers.values()) rec.localHelpersByName = effectiveFileHelpers;
  const declarations = [];

  for (const record of [...declByLocalName.values(), ...anonymousDecls]) {
    const ownerName = record.localName ?? ([...record.exportedNames][0] || 'default');
    let graph = { routes: [], middlewareMounts: [], externalMounts: [] };

    if (record.kind === 'factory') {
      const factoryRouterVars = collectRouterVarsInScope(
        record.bodyNode,
        routerAliases,
        expressAliases,
        relPath,
        ownerName,
        errors,
      );
      if (factoryRouterVars.size > 0) {
        graph = extractRouterGraphFromScope({
          relPath,
          ownerName,
          scopeNode: record.bodyNode,
          rootRouterVars: factoryRouterVars,
          routerAliases,
          expressAliases,
          localFactoryNames,
          importedSymbols,
          errors,
          localHelpersByName: effectiveFileHelpers,
          helperByExportKey,
        });
      }
    } else if (record.kind === 'var') {
      graph = extractRouterGraphFromScope({
        relPath,
        ownerName,
        scopeNode: sourceFile,
        rootRouterVars: new Set([record.localName]),
        routerAliases,
        expressAliases,
        localFactoryNames,
        importedSymbols,
        errors,
        localHelpersByName: effectiveFileHelpers,
        helperByExportKey,
        knownMountReceivers: allTopLevelRouterVars,
      });

      const { routerAliasToRoot: topAliases, routeBuilderMap: topBuilders, capped: topCapped } = buildScopeRouterAliases(
        sourceFile,
        allTopLevelRouterVars,
        ROUTER_KNOWN_METHODS,
        relPath,
        ownerName,
        errors,
      );
      if (topCapped) {
        errors.push(`${relPath} (${ownerName}): router alias propagation exceeded bounded iteration limit (${MAX_SCOPE_ALIAS_ITERATIONS}) and failed closed`);
      }
      walkAst(sourceFile, (node) => {
        if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
        const recvInfo = resolveRouterChainRoot(node.expression.expression, topAliases, topBuilders, ROUTER_KNOWN_METHODS);
        if (!recvInfo) return;
        if (recvInfo.kind === 'overflow') {
          errors.push(`${relPath} (${ownerName}): chained router call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
          return;
        }
        if (recvInfo.kind !== 'router' || recvInfo.rootVar !== record.localName) return;
        if (node.expression.name.text !== 'use') return;
        const args = node.arguments;
        for (let i = 0; i < args.length; i += 1) {
          const a = unwrap(args[i]);
          const childRoot = a && ts.isIdentifier(a) ? topAliases.get(a.text) : null;
          if (childRoot && allTopLevelRouterVars.has(childRoot) && childRoot !== record.localName) {
            const prefixEval = evaluateStaticString(args[0]);
            if (prefixEval.kind === 'overflow') {
              errors.push(`${relPath} (${ownerName}): static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
              continue;
            }
            const prefix = prefixEval.kind === 'string' ? prefixEval.value : null;
            const prefixClass = prefix !== null ? classifyExpress5Path(prefix) : null;
            if (i === 0 || prefix === null || !prefix.startsWith('/') || !prefixClass || prefixClass.kind !== 'static') {
              errors.push(`${relPath} (${ownerName}): nested router mount uses unresolved, dynamic, parameterized, or wildcard mount prefix (fail-closed)`);
            } else {
              graph.externalMounts.push({ prefix, child: { kind: 'local_factory', name: childRoot } });
            }
          }
        }
      });
    }

    declarations.push({
      id: `${relPath}::${ownerName}`,
      relPath,
      name: ownerName,
      exportedNames: record.exportedNames,
      routes: graph.routes,
      middlewareMounts: graph.middlewareMounts,
      externalMounts: graph.externalMounts,
    });
  }

  return declarations;
}

function parseRoutePatternSignature(fullApiPath) {
  const segments = fullApiPath.slice('/api/'.length).split('/');
  const staticParts = [];
  const dynamicIndices = [];
  segments.forEach((seg, idx) => {
    if (seg.startsWith(':')) dynamicIndices.push(idx);
    else staticParts.push(`${idx}=${seg}`);
  });
  return `len=${segments.length}|static=${staticParts.join(',')}|dyn=${dynamicIndices.join(',')}`;
}

function parseProtectedNonApiSignature(fullPath) {
  let ns = '';
  if (fullPath.startsWith('/internal/')) ns = '/internal';
  else if (fullPath.startsWith('/vertraege/')) ns = '/vertraege';
  else return null;
  const segments = fullPath.slice(ns.length + 1).split('/');
  const staticParts = [];
  const dynamicIndices = [];
  segments.forEach((seg, idx) => {
    if (seg.startsWith(':')) dynamicIndices.push(idx);
    else staticParts.push(`${idx}=${seg}`);
  });
  return `ns=${ns}|len=${segments.length}|static=${staticParts.join(',')}|dyn=${dynamicIndices.join(',')}`;
}

function extractProtectedNonApiParamSignaturesFromRoutePolicy(sourceFile, errors = null) {
  const signatures = new Set();
  walkAst(sourceFile, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
    if (node.name.text !== 'PROTECTED_NON_API_PARAM_ROUTES' || !node.initializer) return;
    const arr = unwrap(node.initializer);
    if (!arr || !ts.isArrayLiteralExpression(arr)) return;
    for (const el of arr.elements) {
      const routeEval = evaluateStaticString(el);
      if (routeEval.kind === 'overflow') {
        if (errors) errors.push(`routePolicy.ts: static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
        continue;
      }
      const route = routeEval.kind === 'string' ? routeEval.value : null;
      if (route) {
        const sig = parseProtectedNonApiSignature(route);
        if (sig) signatures.add(sig);
      }
    }
  });
  return signatures;
}

function extractDynamicParamSignaturesFromRoutePolicy(sourceFile, errors = null) {
  const signatures = new Set();
  walkAst(sourceFile, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
    if (node.name.text !== 'DYNAMIC_PARAM_ROUTE_PATTERNS' || !node.initializer) return;
    const arr = unwrap(node.initializer);
    if (!arr || !ts.isArrayLiteralExpression(arr)) return;
    for (const el of arr.elements) {
      const obj = unwrap(el);
      if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
      let len = null;
      const staticParts = [];
      const dynamicIndices = [];
      for (const prop of obj.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const propName = ts.isIdentifier(prop.name) ? prop.name.text : null;
        if (propName === 'length') {
          const val = unwrap(prop.initializer);
          if (val && ts.isNumericLiteral(val)) len = Number(val.text);
        } else if (propName === 'staticSegments') {
          const val = unwrap(prop.initializer);
          if (val && ts.isObjectLiteralExpression(val)) {
            for (const sp of val.properties) {
              if (!ts.isPropertyAssignment(sp)) continue;
              const k = ts.isNumericLiteral(sp.name) || ts.isIdentifier(sp.name) || ts.isStringLiteral(sp.name)
                ? Number(sp.name.text)
                : NaN;
              const vEval = evaluateStaticString(sp.initializer);
              if (vEval.kind === 'overflow') {
                if (errors) errors.push(`routePolicy.ts: static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
                continue;
              }
              const v = vEval.kind === 'string' ? vEval.value : null;
              if (Number.isInteger(k) && v !== null) staticParts.push(`${k}=${v}`);
            }
          }
        } else if (propName === 'dynamicIndices') {
          const val = unwrap(prop.initializer);
          if (val && ts.isNewExpression(val) && val.arguments?.length) {
            const setArg = unwrap(val.arguments[0]);
            if (setArg && ts.isArrayLiteralExpression(setArg)) {
              for (const item of setArg.elements) {
                const num = unwrap(item);
                if (num && ts.isNumericLiteral(num)) dynamicIndices.push(Number(num.text));
              }
            }
          }
        }
      }
      if (len !== null) {
        staticParts.sort();
        dynamicIndices.sort((a, b) => a - b);
        signatures.add(`len=${len}|static=${staticParts.join(',')}|dyn=${dynamicIndices.join(',')}`);
      }
    }
  });
  return signatures;
}

/**
 * Single canonical Express 5 route/mount extraction engine shared by BOTH
 * `inspectAiRoutePolicyBoundary` and `resolveCanonicalRouterRoutes` (F4-ADV-05).
 *
 * Maintains explicit 4-way separation:
 * - `endpointRoutes` (inline + mounted router HTTP verb / `.route()` registrations)
 * - `nestedRouterMounts` (`mountsByDeclId`)
 * - `middlewareMounts` (`app.use()` / `router.use()` non-router middleware mounts)
 * - `globalCatchAllRoutes` (root wildcard fallbacks overlapping protected namespaces)
 */
function extractCanonicalAppModel({ server, routerFiles = {} }) {
  const errors = [];
  const parsedServer = parseStrict('server.ts', server);
  if (parsedServer.error) {
    return {
      parsedServer: null,
      routerDeclarationsByFile: new Map(),
      declById: new Map(),
      mountsByDeclId: new Map(),
      endpointRoutes: [],
      middlewareMounts: [],
      globalCatchAllRoutes: [],
      appAudit: null,
      errors: [parsedServer.error],
    };
  }

  const normalizedRouterSources = new Map();
  if (routerFiles && typeof routerFiles === 'object') {
    for (const [rawRel, entry] of Object.entries(routerFiles)) {
      const rel = rawRel.replaceAll('\\', '/');
      const src = typeof entry === 'string' ? entry : entry?.source;
      normalizedRouterSources.set(rel, src);
    }
  }
  const availableRouterPaths = new Set(normalizedRouterSources.keys());

  const importedRouterSymbols = collectImportsInFile('server.ts', parsedServer.sourceFile, availableRouterPaths);
  const { routerAliases: serverRouterAliases, expressAliases: serverExpressAliases } = collectExpressAndRouterAliases(parsedServer.sourceFile);

  const parsedRouterFiles = new Map();
  const helperByExportKey = new Map();
  const localHelpersByFile = new Map();

  for (const [relPath, fileSource] of normalizedRouterSources.entries()) {
    const parsed = parseStrict(relPath, fileSource);
    if (parsed.error) {
      errors.push(parsed.error);
      continue;
    }
    parsedRouterFiles.set(relPath, parsed.sourceFile);
    const { routerAliases: fileRouterAliases, expressAliases: fileExpressAliases } = collectExpressAndRouterAliases(parsed.sourceFile);
    const fileImported = collectImportsInFile(relPath, parsed.sourceFile, availableRouterPaths);
    const localFactoryNames = new Set();
    for (const stmt of parsed.sourceFile.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body && isRouterFactoryFunctionBody(stmt.body, fileRouterAliases, fileExpressAliases)) {
        localFactoryNames.add(stmt.name.text);
      }
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer) {
            const init = unwrap(decl.initializer);
            if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.body && isRouterFactoryFunctionBody(init.body, fileRouterAliases, fileExpressAliases)) {
              localFactoryNames.add(decl.name.text);
            }
          }
        }
      }
    }
    const { localHelpers, exportHelpers } = collectHelperFunctionsFromStatements(relPath, parsed.sourceFile.statements, {
      sourceFile: parsed.sourceFile,
      routerAliases: fileRouterAliases,
      expressAliases: fileExpressAliases,
      importedSymbols: fileImported,
      localFactoryNames,
      includeExportedNames: true,
    });
    for (const rec of localHelpers.values()) rec.localHelpersByName = localHelpers;
    localHelpersByFile.set(relPath, localHelpers);
    for (const [k, rec] of exportHelpers.entries()) helperByExportKey.set(k, rec);
  }

  const routerDeclarationsByFile = new Map();
  const declById = new Map();
  const declByExportSymbolKey = new Map();
  for (const [relPath, sf] of parsedRouterFiles.entries()) {
    const decls = inspectRouterDeclarationsInFile(relPath, sf, availableRouterPaths, errors, {
      helperByExportKey,
      localHelpersByName: localHelpersByFile.get(relPath) ?? new Map(),
    });
    if (decls.length > 0) {
      routerDeclarationsByFile.set(relPath, decls);
      for (const d of decls) {
        declById.set(d.id, d);
        for (const expName of d.exportedNames) {
          declByExportSymbolKey.set(`${relPath}::${expName}`, d);
        }
      }
    }
  }

  // Audit server.ts Router() strictness, computed express calls, and unsupported IIFE/method factories
  walkAst(parsedServer.sourceFile, (node) => {
    if (isComputedExpressCtorCall(node, serverExpressAliases)) {
      errors.push('server.ts: computed bracket call on Express module fails closed');
    }
    if (isRouterCtorCall(node, serverRouterAliases, serverExpressAliases)) {
      if (!isRouterOptionsStrict(node)) {
        errors.push('server.ts: Router() must explicitly pass { caseSensitive: true, strict: true }');
      }
      let cur = node.parent;
      while (cur && cur !== parsedServer.sourceFile) {
        if (ts.isMethodDeclaration(cur) || ts.isGetAccessorDeclaration(cur)) {
          errors.push('server.ts: unsupported object/class-method Router() factory fails closed');
          break;
        }
        if (
          (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur))
          && cur.parent
          && (ts.isCallExpression(cur.parent) || (ts.isParenthesizedExpression(cur.parent) && cur.parent.parent && ts.isCallExpression(cur.parent.parent)))
        ) {
          const callParent = ts.isCallExpression(cur.parent) ? cur.parent : cur.parent.parent;
          if (unwrap(callParent.expression) === cur) {
            errors.push('server.ts: unsupported IIFE Router() factory fails closed');
            break;
          }
        }
        if (ts.isFunctionDeclaration(cur) && cur.parent === parsedServer.sourceFile) break;
        cur = cur.parent;
      }
    }
  });

  const serverTopLevelHelpers = collectHelperFunctionsFromStatements('server.ts', parsedServer.sourceFile.statements, {
    sourceFile: parsedServer.sourceFile,
    routerAliases: serverRouterAliases,
    expressAliases: serverExpressAliases,
    importedSymbols: importedRouterSymbols,
    localFactoryNames: new Set(),
    includeExportedNames: false,
  }).localHelpers;
  for (const rec of serverTopLevelHelpers.values()) rec.localHelpersByName = serverTopLevelHelpers;

  const serverTopLevelDecls = inspectRouterDeclarationsInFile('server.ts', parsedServer.sourceFile, availableRouterPaths, errors, {
    helperByExportKey,
    localHelpersByName: serverTopLevelHelpers,
    excludeFunctionNames: new Set(['baueApp']),
    skipRouterStrictAudit: true,
  });
  const serverLocalDeclByName = new Map();
  if (serverTopLevelDecls.length > 0) {
    routerDeclarationsByFile.set('server.ts', [...serverTopLevelDecls]);
    for (const d of serverTopLevelDecls) {
      declById.set(d.id, d);
      serverLocalDeclByName.set(d.name, d);
    }
  }

  const baueApp = findTopLevelFunction(parsedServer.sourceFile, 'baueApp');
  const mountsByDeclId = new Map();
  const endpointRoutes = [];
  const middlewareMounts = [];
  const globalCatchAllRoutes = [];
  const appAudit = {
    baueAppFound: Boolean(baueApp && baueApp.body),
    caseSensitivePos: -1,
    strictRoutingPos: -1,
    firstRouteOrUsePos: Number.POSITIVE_INFINITY,
    earlyGuardPos: -1,
    firstMountedRouterOrRoutePos: Number.POSITIVE_INFINITY,
    lastProtectedPosByNs: new Map(PROTECTED_NAMESPACES.map((ns) => [ns, -1])),
    terminalBarrierPosByNs: new Map(),
    firstSurfaceDeliveryPos: Number.POSITIVE_INFINITY,
    hasAiPassgenauigkeitInKi: false,
    hasTranslateInKi: false,
    hasActiveConsentCall: false,
    hasActive403ConsentDenial: false,
    hasActiveKiLimiter: false,
    hasActiveTopfFuer: false,
  };

  const recordProtectedPos = (fullPath, pos) => {
    for (const ns of PROTECTED_NAMESPACES) {
      if (fullPath === ns || fullPath.startsWith(`${ns}/`)) {
        const prev = appAudit.lastProtectedPosByNs.get(ns) ?? -1;
        if (pos > prev) appAudit.lastProtectedPosByNs.set(ns, pos);
      }
    }
  };

  if (baueApp && baueApp.body) {
    const {
      routerAliasToRoot: appAliasToRoot,
      routeBuilderMap: appRouteBuilderMap,
      capped: appAliasCapped,
    } = buildScopeRouterAliases(baueApp.body, new Set(['app']), APP_KNOWN_METHODS, 'server.ts', 'baueApp', errors);
    if (appAliasCapped) {
      errors.push(`server.ts (baueApp): router alias propagation exceeded bounded iteration limit (${MAX_SCOPE_ALIAS_ITERATIONS}) and failed closed`);
    }

    const baueAppHelpers = new Map(serverTopLevelHelpers);
    const scopedBaueAppHelpers = collectHelperFunctionsFromStatements('server.ts', baueApp.body.statements, {
      sourceFile: parsedServer.sourceFile,
      routerAliases: serverRouterAliases,
      expressAliases: serverExpressAliases,
      importedSymbols: importedRouterSymbols,
      localFactoryNames: new Set(serverLocalDeclByName.keys()),
      includeExportedNames: false,
    }).localHelpers;
    for (const [k, v] of scopedBaueAppHelpers.entries()) {
      v.localHelpersByName = baueAppHelpers;
      baueAppHelpers.set(k, v);
    }

    // F4-ADV-01: Discover both initialized and uninitialized-then-assigned local routers in baueApp()
    const localAppRouterVars = collectRouterVarsInScope(
      baueApp.body,
      serverRouterAliases,
      serverExpressAliases,
      'server.ts',
      'baueApp',
      errors,
    );
    let localAppRouterAliasToRoot = new Map();
    if (localAppRouterVars.size > 0) {
      const localGraph = extractRouterGraphFromScope({
        relPath: 'server.ts',
        ownerName: 'baueApp',
        scopeNode: baueApp.body,
        rootRouterVars: localAppRouterVars,
        routerAliases: serverRouterAliases,
        expressAliases: serverExpressAliases,
        localFactoryNames: new Set(serverLocalDeclByName.keys()),
        importedSymbols: importedRouterSymbols,
        errors,
        localHelpersByName: baueAppHelpers,
        helperByExportKey,
        returnPerVar: true,
        knownMountReceivers: new Set(appAliasToRoot.keys()),
      });
      localAppRouterAliasToRoot = localGraph.routerAliasToRoot;
      const serverDeclsList = routerDeclarationsByFile.get('server.ts') ?? [];
      for (const varName of localAppRouterVars) {
        const declId = `server.ts::baueApp::${varName}`;
        const extMounts = [];
        for (const edge of localGraph.nestedByVar.get(varName) ?? []) {
          if (edge.child.kind === 'local_var') {
            extMounts.push({ prefix: edge.prefix, child: { kind: 'local_decl_id', id: `server.ts::baueApp::${edge.child.name}` } });
          } else {
            extMounts.push(edge);
          }
        }
        const declRecord = {
          id: declId,
          relPath: 'server.ts',
          name: varName,
          exportedNames: new Set(),
          routes: localGraph.routesByVar.get(varName) ?? [],
          middlewareMounts: localGraph.middlewareMountsByVar.get(varName) ?? [],
          externalMounts: extMounts,
        };
        declById.set(declId, declRecord);
        serverDeclsList.push(declRecord);
      }
      routerDeclarationsByFile.set('server.ts', serverDeclsList);
    }

    const recordInlineAppEndpoint = (routePathOrEval, methodLabel, callNode, pos) => {
      if (routePathOrEval && typeof routePathOrEval === 'object' && routePathOrEval.kind === 'overflow') {
        errors.push(`server.ts: inline app.${methodLabel}() static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
        return;
      }
      const routePath = typeof routePathOrEval === 'string'
        ? routePathOrEval
        : (routePathOrEval && typeof routePathOrEval === 'object' && routePathOrEval.kind === 'string' ? routePathOrEval.value : null);
      if (routePath === null) {
        errors.push(`server.ts: inline app.${methodLabel}() uses dynamic/non-literal route path (fail-closed)`);
        return;
      }
      const classified = classifyExpress5Path(routePath);
      if (classified.kind === 'unsupported') {
        errors.push(`server.ts: inline app.${methodLabel}() uses unsupported Express 5 path "${routePath}" (${classified.reason}) (fail-closed)`);
        return;
      }
      if (classified.isGlobalCatchAll) {
        if (pos < appAudit.firstSurfaceDeliveryPos) appAudit.firstSurfaceDeliveryPos = pos;
        const handlerArg = callNode && callNode.arguments.length >= 2 ? callNode.arguments[callNode.arguments.length - 1] : null;
        globalCatchAllRoutes.push({
          fileName: 'server.ts',
          method: methodLabel,
          path: routePath,
          pos,
          classified,
          hasDefenseInDepthGuard: hasActiveDefenseInDepthNamespaceGuard(handlerArg, parsedServer.sourceFile),
        });
        return;
      }
      endpointRoutes.push({
        fileName: 'server.ts',
        method: methodLabel,
        full: routePath,
        pos,
        classified,
      });
      recordProtectedPos(routePath, pos);
    };

    const recordAppUseCall = (callNode, callPos) => {
      if (hasSpreadArgument(callNode)) {
        errors.push('server.ts: spread arguments in Express app.use() fail closed');
        return;
      }
      const args = callNode.arguments;
      if (args.length < 1) return;
      const arg0 = unwrap(args[0]);
      if (appAudit.earlyGuardPos < 0 && isValidEarlyPathHygieneCallback(arg0)) {
        appAudit.earlyGuardPos = callPos;
      }

      // Detect Vite dev middleware or express.static() surface delivery
      if (args.length === 1 && arg0) {
        const isViteMw = ts.isPropertyAccessExpression(arg0) && arg0.name.text === 'middlewares';
        const isExpressStatic = ts.isCallExpression(arg0)
          && ts.isPropertyAccessExpression(unwrap(arg0.expression))
          && unwrap(arg0.expression).name.text === 'static';
        if ((isViteMw || isExpressStatic) && callPos < appAudit.firstSurfaceDeliveryPos) {
          appAudit.firstSurfaceDeliveryPos = callPos;
        }
      }

      const mountedSymbols = [];
      for (let i = 0; i < args.length; i += 1) {
        const a = unwrap(args[i]);
        if (!a) continue;
        if (isRouterCtorCall(a, serverRouterAliases, serverExpressAliases)) {
          errors.push('server.ts (baueApp): inline anonymous child router in app.use() fails closed');
          continue;
        }
        if (ts.isCallExpression(a)) {
          const callee = unwrap(a.expression);
          if (callee && ts.isIdentifier(callee)) {
            if (importedRouterSymbols.has(callee.text)) {
              const info = importedRouterSymbols.get(callee.text);
              const decl = declByExportSymbolKey.get(`${info.relPath}::${info.exportedName}`);
              if (decl) mountedSymbols.push({ localName: callee.text, argIndex: i, decl, relPath: info.relPath });
            } else if (serverLocalDeclByName.has(callee.text)) {
              const decl = serverLocalDeclByName.get(callee.text);
              mountedSymbols.push({ localName: callee.text, argIndex: i, decl, relPath: 'server.ts' });
            }
          }
        } else if (ts.isIdentifier(a)) {
          if (localAppRouterAliasToRoot.has(a.text)) {
            const rootLocal = localAppRouterAliasToRoot.get(a.text);
            const decl = declById.get(`server.ts::baueApp::${rootLocal}`);
            if (decl) mountedSymbols.push({ localName: rootLocal, argIndex: i, decl, relPath: 'server.ts' });
          } else if (serverLocalDeclByName.has(a.text)) {
            const decl = serverLocalDeclByName.get(a.text);
            mountedSymbols.push({ localName: a.text, argIndex: i, decl, relPath: 'server.ts' });
          } else if (importedRouterSymbols.has(a.text)) {
            const info = importedRouterSymbols.get(a.text);
            const decl = declByExportSymbolKey.get(`${info.relPath}::${info.exportedName}`);
            if (decl) mountedSymbols.push({ localName: a.text, argIndex: i, decl, relPath: info.relPath });
          }
        }
      }

      if (mountedSymbols.length > 0) {
        if (callPos < appAudit.firstMountedRouterOrRoutePos) appAudit.firstMountedRouterOrRoutePos = callPos;
        const prefixEval = evaluateStaticString(args[0]);
        if (prefixEval.kind === 'overflow') {
          errors.push(`server.ts: static route/mount path string evaluation depth exceeded limit (${MAX_ROUTE_STRING_EVAL_DEPTH}) (fail-closed)`);
          return;
        }
        const prefix = prefixEval.kind === 'string' ? prefixEval.value : null;
        const prefixClass = prefix !== null ? classifyExpress5Path(prefix) : null;
        for (const sym of mountedSymbols) {
          if (sym.argIndex === 0 || prefix === null || !prefix.startsWith('/') || !prefixClass || prefixClass.kind !== 'static') {
            errors.push(`server.ts: router "${sym.localName}" (${sym.relPath}) mounted with unresolved, dynamic, parameterized, or wildcard mount prefix`);
          } else {
            if (!mountsByDeclId.has(sym.decl.id)) mountsByDeclId.set(sym.decl.id, new Set());
            mountsByDeclId.get(sym.decl.id).add(prefix);
            recordProtectedPos(prefix, callPos);
          }
        }
        return;
      }

      // Non-router middleware mount: classify path & detect terminal 404 barriers for protected namespaces
      const mwPath = inspectMiddlewareMountPath(args, baueApp.body);
      if (mwPath.dynamicPathError) {
        errors.push(`server.ts: ${mwPath.dynamicPathError}`);
        return;
      }
      if (mwPath.hasPath && mwPath.rawPath !== null) {
        const classified = classifyExpress5Path(mwPath.rawPath);
        if (classified.kind === 'unsupported') {
          errors.push(`server.ts: unsupported Express 5 middleware mount path "${mwPath.rawPath}" (${classified.reason}) fails closed`);
          return;
        }
        middlewareMounts.push({ fileName: 'server.ts', full: mwPath.rawPath, pos: callPos, classified });
        const handlerArg = args[args.length - 1];
        if (PROTECTED_NAMESPACES.includes(mwPath.rawPath) && isTerminalErrorBarrierCallback(handlerArg)) {
          appAudit.terminalBarrierPosByNs.set(mwPath.rawPath, callPos);
        }
      }
    };

    // F4-ADV-02: Walk ALL reachable active code in baueApp() (including if/try/block branches)
    walkActiveCode(baueApp.body, (node) => {
      // Container checks on `app` aliases (F4-ADV-03)
      if (ts.isPropertyAssignment(node)) {
        const val = unwrap(node.initializer);
        if (val && ts.isIdentifier(val) && (appAliasToRoot.has(val.text) || appRouteBuilderMap.has(val.text))) {
          errors.push(`server.ts (baueApp): storing Express app "${val.text}" in object container fails closed`);
        }
      } else if (ts.isShorthandPropertyAssignment(node)) {
        if (appAliasToRoot.has(node.name.text) || appRouteBuilderMap.has(node.name.text)) {
          errors.push(`server.ts (baueApp): storing Express app "${node.name.text}" in object container fails closed`);
        }
      } else if (ts.isArrayLiteralExpression(node)) {
        for (const el of node.elements) {
          if (ts.isOmittedExpression(el)) continue;
          const val = unwrap(ts.isSpreadElement(el) ? el.expression : el);
          if (val && ts.isIdentifier(val) && (appAliasToRoot.has(val.text) || appRouteBuilderMap.has(val.text))) {
            errors.push(`server.ts (baueApp): storing Express app "${val.text}" in array container fails closed`);
          }
        }
      }

      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        if (node.name.text === 'KI_ENDPUNKTE' && node.initializer) {
          const init = unwrap(node.initializer);
          if (init && ts.isNewExpression(init) && init.arguments?.length) {
            const arr = unwrap(init.arguments[0]);
            if (arr && ts.isArrayLiteralExpression(arr)) {
              for (const el of arr.elements) {
                const str = staticString(el);
                if (str === '/api/ai-passgenauigkeit') appAudit.hasAiPassgenauigkeitInKi = true;
                if (str === '/api/translate') appAudit.hasTranslateInKi = true;
              }
            }
          }
        }
        if (node.name.text === 'kiLimiter' && node.initializer) {
          const init = unwrap(node.initializer);
          if (init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'rateLimit') {
            appAudit.hasActiveKiLimiter = true;
          }
        }
      }

      // Bracket dispatch on Express app (`app['m-search']`, `app['get']`, `app[m]`) -> fail closed
      if (ts.isCallExpression(node) && ts.isElementAccessExpression(node.expression)) {
        const recvInfo = resolveRouterChainRoot(node.expression.expression, appAliasToRoot, appRouteBuilderMap, APP_KNOWN_METHODS);
        if (recvInfo) {
          if (recvInfo.kind === 'overflow') {
            errors.push(`server.ts: chained app call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
          } else {
            errors.push('server.ts: computed/bracket method dispatch on Express app fails closed');
          }
        }
      }

      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const recvInfo = resolveRouterChainRoot(node.expression.expression, appAliasToRoot, appRouteBuilderMap, APP_KNOWN_METHODS);
        const methodName = node.expression.name.text;
        const pos = node.getStart(parsedServer.sourceFile);
        if (recvInfo) {
          if (recvInfo.kind === 'obfuscated_receiver') {
            errors.push(`server.ts: obfuscated comma/conditional Express receiver "${recvInfo.rootVar}" fails closed`);
          } else if (recvInfo.kind === 'overflow') {
            errors.push(`server.ts: chained app call depth exceeded limit (${MAX_CHAIN_DEPTH}) (fail-closed)`);
          } else if (recvInfo.kind === 'unknown_chain') {
            errors.push('server.ts: unresolved chained app call fails closed');
          } else if (recvInfo.kind === 'route_builder') {
            if (!EXPRESS_HTTP_METHODS.has(methodName)) {
              errors.push(`server.ts: unresolved chained app.route() method "${methodName}" fails closed`);
            } else if (hasSpreadArgument(node)) {
              errors.push(`server.ts: spread arguments in Express app.route().${methodName}() fail closed`);
            }
          } else if (!APP_KNOWN_METHODS.has(methodName)) {
            errors.push(`server.ts: unknown Express app method "${methodName}" fails closed`);
          } else if (methodName === 'set' && node.arguments.length >= 2) {
            const key = staticString(node.arguments[0]);
            const val = unwrap(node.arguments[1]);
            if (key === 'case sensitive routing' && val?.kind === ts.SyntaxKind.TrueKeyword && appAudit.caseSensitivePos < 0) {
              appAudit.caseSensitivePos = pos;
            }
            if (key === 'strict routing' && val?.kind === ts.SyntaxKind.TrueKeyword && appAudit.strictRoutingPos < 0) {
              appAudit.strictRoutingPos = pos;
            }
          } else if (methodName === 'use') {
            if (pos < appAudit.firstRouteOrUsePos) appAudit.firstRouteOrUsePos = pos;
            recordAppUseCall(node, pos);
          } else if (methodName === 'route') {
            if (pos < appAudit.firstRouteOrUsePos) appAudit.firstRouteOrUsePos = pos;
            if (pos < appAudit.firstMountedRouterOrRoutePos) appAudit.firstMountedRouterOrRoutePos = pos;
            if (hasSpreadArgument(node)) {
              errors.push('server.ts: spread arguments in Express app.route() fail closed');
            } else {
              const routePathEval = node.arguments.length >= 1 ? evaluateStaticString(node.arguments[0]) : { kind: 'dynamic' };
              recordInlineAppEndpoint(routePathEval, 'route', node, pos);
            }
          } else if (EXPRESS_HTTP_METHODS.has(methodName)) {
            if (hasSpreadArgument(node)) {
              errors.push(`server.ts: spread arguments in Express app.${methodName}() fail closed`);
            } else if (node.arguments.length >= 2 || (methodName !== 'get' && node.arguments.length >= 1)) {
              if (pos < appAudit.firstRouteOrUsePos) appAudit.firstRouteOrUsePos = pos;
              if (pos < appAudit.firstMountedRouterOrRoutePos) appAudit.firstMountedRouterOrRoutePos = pos;
              const routePathEval = evaluateStaticString(node.arguments[0]);
              recordInlineAppEndpoint(routePathEval, methodName, node, pos);
            }
          }
        }
      }

      // Helper-mediated app mounts & routes (zero hardcoded exemptions)
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const isAppReceiverUse = Boolean(
          ts.isCallExpression(node)
          && ts.isPropertyAccessExpression(node.expression)
          && node.expression.name.text === 'use'
          && resolveRouterChainRoot(node.expression.expression, appAliasToRoot, appRouteBuilderMap, APP_KNOWN_METHODS),
        );
        if (!isAppReceiverUse) {
          const callArgs = node.arguments ?? [];
          const pos = node.getStart(parsedServer.sourceFile);
          for (let i = 0; i < callArgs.length; i += 1) {
            const arg = unwrap(callArgs[i]);
            if (!arg) continue;
            if (ts.isIdentifier(arg)) {
              if (appRouteBuilderMap.has(arg.text)) {
                errors.push(`server.ts (baueApp): passing Express route builder "${arg.text}" to unresolved helper call fails closed`);
                continue;
              }
              if (!appAliasToRoot.has(arg.text)) continue;

              let resolvedHelper = null;
              if (ts.isCallExpression(node)) {
                const callee = unwrap(node.expression);
                if (callee && ts.isIdentifier(callee)) {
                  if (baueAppHelpers.has(callee.text)) {
                    resolvedHelper = baueAppHelpers.get(callee.text);
                  } else if (importedRouterSymbols.has(callee.text)) {
                    const info = importedRouterSymbols.get(callee.text);
                    resolvedHelper = helperByExportKey.get(`${info.relPath}::${info.exportedName}`) ?? null;
                  }
                }
              }

              if (!resolvedHelper) {
                errors.push(`server.ts (baueApp): passing Express app "${arg.text}" to unresolved helper call fails closed`);
                continue;
              }
              const param = resolvedHelper.params[i];
              if (!param || param.dotDotDotToken || !ts.isIdentifier(param.name) || !resolvedHelper.bodyNode) {
                errors.push(`server.ts (baueApp): passing Express app "${arg.text}" to helper "${resolvedHelper.name}" with unsupported parameter shape fails closed`);
                continue;
              }
              const helperGraph = extractRouterGraphFromScope({
                relPath: resolvedHelper.relPath,
                ownerName: `baueApp->${resolvedHelper.name}`,
                scopeNode: resolvedHelper.bodyNode,
                rootRouterVars: new Set([param.name.text]),
                routerAliases: resolvedHelper.routerAliases,
                expressAliases: resolvedHelper.expressAliases ?? new Set(['express']),
                localFactoryNames: resolvedHelper.localFactoryNames,
                importedSymbols: resolvedHelper.importedSymbols,
                errors,
                localHelpersByName: resolvedHelper.localHelpersByName ?? new Map(),
                helperByExportKey,
                helperDepth: 1,
                visitedHelpers: new Set([resolvedHelper.key]),
                knownMethods: APP_KNOWN_METHODS,
              });
              for (const r of helperGraph.routes) {
                if (pos < appAudit.firstRouteOrUsePos) appAudit.firstRouteOrUsePos = pos;
                if (pos < appAudit.firstMountedRouterOrRoutePos) appAudit.firstMountedRouterOrRoutePos = pos;
                recordInlineAppEndpoint(r, `helper(${resolvedHelper.name})`, null, pos);
              }
              for (const mw of helperGraph.middlewareMounts) {
                middlewareMounts.push({
                  fileName: `server.ts->${resolvedHelper.name}`,
                  full: mw,
                  pos,
                  classified: classifyExpress5Path(mw),
                });
              }
              for (const em of helperGraph.externalMounts) {
                if (pos < appAudit.firstRouteOrUsePos) appAudit.firstRouteOrUsePos = pos;
                if (pos < appAudit.firstMountedRouterOrRoutePos) appAudit.firstMountedRouterOrRoutePos = pos;
                let targetDecl = null;
                if (em.child.kind === 'local_factory') {
                  targetDecl = declById.get(`${resolvedHelper.relPath}::${em.child.name}`) ?? null;
                } else if (em.child.kind === 'external') {
                  targetDecl = declByExportSymbolKey.get(`${em.child.relPath}::${em.child.exportedName}`) ?? null;
                }
                if (targetDecl) {
                  if (!mountsByDeclId.has(targetDecl.id)) mountsByDeclId.set(targetDecl.id, new Set());
                  mountsByDeclId.get(targetDecl.id).add(em.prefix);
                  recordProtectedPos(em.prefix, pos);
                } else {
                  errors.push(`server.ts (baueApp->${resolvedHelper.name}): nested child router target could not be resolved statically (fail-closed)`);
                }
              }
            } else {
              const embeddedAppId = findEmbeddedTrackedRouterId(arg, appAliasToRoot, appRouteBuilderMap);
              if (embeddedAppId) {
                errors.push(`server.ts (baueApp): passing Express app "${embeddedAppId}" inside compound argument to unresolved helper call fails closed`);
              }
            }
          }
        }
      }

      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (node.expression.text === 'zweckErlaubt' && node.arguments.length >= 2 && staticString(node.arguments[1]) === 'ki_auswertung') {
          appAudit.hasActiveConsentCall = true;
        }
        if (node.expression.text === 'topfFuer' && node.arguments.length >= 2) {
          const arg1Text = node.arguments[1].getText(parsedServer.sourceFile).replace(/\s+/g, '');
          if (arg1Text === 'KI_ENDPUNKTE.has(pfad)') appAudit.hasActiveTopfFuer = true;
        }
      }

      if (ts.isIfStatement(node) && !isStaticallyFalseCondition(node.expression)) {
        const condText = node.expression.getText(parsedServer.sourceFile);
        if (condText.includes('KI_ENDPUNKTE.has(pfad)') && condText.includes('kiEinwilligung')) {
          if (activeBlockReturnsStatusJson(node.thenStatement, 403, 'einwilligung_fehlt')) {
            appAudit.hasActive403ConsentDenial = true;
          }
        }
      }
    });
  }

  // Propagate nested subrouter mounts identically for BOTH inspect & resolveCanonicalRouterRoutes
  if (routerDeclarationsByFile.size > 0) {
    propagateNestedRouterMounts({
      declById,
      declByExportSymbolKey,
      mountsByDeclId,
      errors,
      recordUnresolved: true,
    });
  }

  // Expand all mounted router endpointRoutes and middlewareMounts
  for (const [relPath, decls] of routerDeclarationsByFile.entries()) {
    for (const decl of decls) {
      const prefixes = mountsByDeclId.get(decl.id);
      if (!prefixes || prefixes.size === 0) continue;
      for (const prefix of prefixes) {
        for (const routePath of decl.routes) {
          const full = joinMountPath(prefix, routePath);
          endpointRoutes.push({
            fileName: `${relPath}#${decl.name}`,
            method: 'router',
            full,
            pos: -1,
            classified: classifyExpress5Path(full),
          });
        }
        for (const mwPath of decl.middlewareMounts ?? []) {
          const full = joinMountPath(prefix, mwPath);
          middlewareMounts.push({
            fileName: `${relPath}#${decl.name}`,
            full,
            pos: -1,
            classified: classifyExpress5Path(full),
          });
        }
      }
    }
  }

  return {
    parsedServer,
    routerDeclarationsByFile,
    declById,
    mountsByDeclId,
    endpointRoutes,
    middlewareMounts,
    globalCatchAllRoutes,
    appAudit,
    errors,
  };
}

export function inspectAiRoutePolicyBoundary({
  server,
  route,
  aiBudget,
  safetyService,
  routePolicy,
  routerFiles = {},
}) {
  const errors = [];

  const parsedServerCheck = parseStrict('server.ts', server);
  if (parsedServerCheck.error) return [parsedServerCheck.error];
  const parsedRoute = parseStrict('src/server/routes/aiPassgenauigkeit.ts', route);
  if (parsedRoute.error) return [parsedRoute.error];
  const parsedBudget = parseStrict('src/server/aiBudget.ts', aiBudget);
  if (parsedBudget.error) return [parsedBudget.error];
  const parsedSafety = parseStrict('src/server/safetyService.ts', safetyService);
  if (parsedSafety.error) return [parsedSafety.error];
  const parsedPolicy = parseStrict('src/server/routePolicy.ts', routePolicy);
  if (parsedPolicy.error) return [parsedPolicy.error];

  for (const [label, sf] of [
    ['server.ts', parsedServerCheck.sourceFile],
    ['src/server/aiBudget.ts', parsedBudget.sourceFile],
    ['src/server/safetyService.ts', parsedSafety.sourceFile],
  ]) {
    if (hasSkipConsentAst(sf)) {
      errors.push(`${label}: generic skipConsent bypass identifier/property is forbidden`);
    }
  }

  // Run unified canonical Express 5 route/mount extraction engine
  const model = extractCanonicalAppModel({ server, routerFiles });
  for (const err of model.errors) errors.push(err);

  const { appAudit, routerDeclarationsByFile, mountsByDeclId, endpointRoutes, middlewareMounts, globalCatchAllRoutes } = model;

  if (!appAudit || !appAudit.baueAppFound) {
    errors.push('server.ts: exported function baueApp() missing');
  } else {
    if (appAudit.caseSensitivePos < 0 || appAudit.caseSensitivePos > appAudit.firstRouteOrUsePos) {
      errors.push('server.ts: app.set("case sensitive routing", true) must execute directly in baueApp() before any router/route registration');
    }
    if (appAudit.strictRoutingPos < 0 || appAudit.strictRoutingPos > appAudit.firstRouteOrUsePos) {
      errors.push('server.ts: app.set("strict routing", true) must execute directly in baueApp() before any router/route registration');
    }
    if (appAudit.earlyGuardPos < 0 || appAudit.earlyGuardPos > appAudit.firstMountedRouterOrRoutePos) {
      errors.push('server.ts: active early path-hygiene guard (400 malformed_api_path / 404 uppercase & trailing-slash) must mount before every route and sub-router');
    }
    if (!appAudit.hasAiPassgenauigkeitInKi) errors.push('server.ts: "/api/ai-passgenauigkeit" must be registered in KI_ENDPUNKTE');
    if (!appAudit.hasTranslateInKi) errors.push('server.ts: "/api/translate" must be registered in KI_ENDPUNKTE');
    if (!appAudit.hasActiveKiLimiter) errors.push('server.ts: active central kiLimiter missing in baueApp()');
    if (!appAudit.hasActiveTopfFuer) errors.push('server.ts: active topfFuer(pfad, KI_ENDPUNKTE.has(pfad)) routing missing in baueApp()');
    if (!appAudit.hasActiveConsentCall) errors.push('server.ts: active zweckErlaubt(..., "ki_auswertung") check missing in baueApp()');
    if (!appAudit.hasActive403ConsentDenial) errors.push('server.ts: active HTTP 403 einwilligung_fehlt consent denial missing in baueApp()');

    // Condition A2: Complete 3-namespace fallback isolation (`/api`, `/internal`, `/vertraege`)
    const hasSurfaceOrCatchAll = appAudit.firstSurfaceDeliveryPos < Number.POSITIVE_INFINITY || globalCatchAllRoutes.length > 0;
    if (hasSurfaceOrCatchAll) {
      for (const ns of PROTECTED_NAMESPACES) {
        const barrierPos = appAudit.terminalBarrierPosByNs.get(ns) ?? -1;
        const lastNsRoutePos = appAudit.lastProtectedPosByNs.get(ns) ?? -1;
        if (barrierPos < 0 || barrierPos > appAudit.firstSurfaceDeliveryPos || (lastNsRoutePos >= 0 && barrierPos < lastNsRoutePos)) {
          errors.push(`server.ts: missing or misordered terminal 404 barrier for protected namespace "${ns}" before Vite/static/global catch-all fallback (fail-closed)`);
        }
      }
      for (const catchAll of globalCatchAllRoutes) {
        if (
          catchAll.pos <= appAudit.caseSensitivePos
          || catchAll.pos <= appAudit.strictRoutingPos
          || catchAll.pos <= appAudit.earlyGuardPos
        ) {
          errors.push(`server.ts: global catch-all fallback "${catchAll.path}" must be registered after app.set() and early path-hygiene guard (fail-closed)`);
        }
        for (const ns of PROTECTED_NAMESPACES) {
          const lastNsRoutePos = appAudit.lastProtectedPosByNs.get(ns) ?? -1;
          const barrierPos = appAudit.terminalBarrierPosByNs.get(ns) ?? -1;
          if (lastNsRoutePos >= 0 && catchAll.pos < lastNsRoutePos) {
            errors.push(`server.ts: global catch-all fallback "${catchAll.path}" registered before protected namespace "${ns}" routes/mounts (fail-closed)`);
          }
          if (barrierPos >= 0 && catchAll.pos < barrierPos) {
            errors.push(`server.ts: global catch-all fallback "${catchAll.path}" registered before terminal 404 barrier for "${ns}" (fail-closed)`);
          }
        }
        if (!catchAll.hasDefenseInDepthGuard) {
          errors.push(`server.ts: global catch-all fallback "${catchAll.path}" missing active defense-in-depth targetsProtectedNamespace() 404 guard (fail-closed)`);
        }
      }
    }
  }

  // 2. Inspect src/server/routes/aiPassgenauigkeit.ts
  const aiPassFn = findTopLevelFunction(parsedRoute.sourceFile, 'createAiPassgenauigkeitRouter');
  if (!aiPassFn || !aiPassFn.body) {
    errors.push('aiPassgenauigkeit.ts: createAiPassgenauigkeitRouter missing');
  } else {
    let hasRoutePost = false;
    let hasCurrentUser = false;
    let hasEndpointId = false;
    walkActiveCode(aiPassFn.body, (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        if (node.expression.name.text === 'post' && staticString(node.arguments[0]) === '/ai-passgenauigkeit') hasRoutePost = true;
        if (node.expression.name.text === 'currentUserId') hasCurrentUser = true;
        if (node.expression.name.text === 'answer' && staticString(node.arguments[0]) === '/api/ai-passgenauigkeit') hasEndpointId = true;
      }
    });
    if (!hasRoutePost) errors.push('aiPassgenauigkeit.ts: router.post("/ai-passgenauigkeit") missing');
    if (!hasCurrentUser) errors.push('aiPassgenauigkeit.ts: deps.currentUserId(req) check missing');
    if (!hasEndpointId) errors.push('aiPassgenauigkeit.ts: "/api/ai-passgenauigkeit" budget endpoint identity missing');
  }

  // 3. Inspect src/server/aiBudget.ts
  let hasLiteralFalseActivationGate = false;
  for (const stmt of parsedBudget.sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === 'MANDATORY_SAFETY_AI_ACTIVATED' && decl.initializer) {
        const init = unwrap(decl.initializer);
        if (init?.kind === ts.SyntaxKind.FalseKeyword) hasLiteralFalseActivationGate = true;
      }
    }
  }
  if (!hasLiteralFalseActivationGate) {
    errors.push('aiBudget.ts: MANDATORY_SAFETY_AI_ACTIVATED must be a literal false default-closed activation gate');
  }

  const guardedFn = findTopLevelFunction(parsedBudget.sourceFile, 'createGuardedAIClient');
  if (!guardedFn || !guardedFn.body) {
    errors.push('aiBudget.ts: createGuardedAIClient missing');
  } else {
    let hasActiveConsentVerifiedThrow = false;
    let hasActiveSafetyEndpointPurposeGuard = false;
    let hasActiveMandatorySafetyLockThrow = false;
    let hasOptionalOnlyOpenAiFallback = false;

    walkActiveCode(guardedFn.body, (node) => {
      if (ts.isIfStatement(node) && !isStaticallyFalseCondition(node.expression)) {
        const cond = node.expression.getText(parsedBudget.sourceFile).replace(/\s+/g, '');
        const thenText = node.thenStatement.getText(parsedBudget.sourceFile);
        if (cond.includes("context.consentState!=='verified'") && thenText.includes('throw new AiConsentRequiredError()')) {
          hasActiveConsentVerifiedThrow = true;
        }
        if (
          cond.includes("context.endpoint!=='/api/messages/send'")
          && cond.includes("context.purpose!=='mandatory_chat_safety_screening'")
          && thenText.includes('throw new AiConsentRequiredError()')
        ) {
          hasActiveSafetyEndpointPurposeGuard = true;
        }
        if (cond === '!MANDATORY_SAFETY_AI_ACTIVATED' && thenText.includes('throw new MandatorySafetyAiDisabledError()')) {
          hasActiveMandatorySafetyLockThrow = true;
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'allowOpenAiFallback' && node.initializer) {
        const initText = node.initializer.getText(parsedBudget.sourceFile).replace(/\s+/g, '');
        if (initText.includes("boundaryMode==='optional_consent_required'") && initText.includes('fallbackConfig.enabled')) {
          hasOptionalOnlyOpenAiFallback = true;
        }
      }
    });

    if (!hasActiveConsentVerifiedThrow) errors.push('aiBudget.ts: active consentState !== "verified" -> AiConsentRequiredError guard missing');
    if (!hasActiveSafetyEndpointPurposeGuard) errors.push('aiBudget.ts: active mandatory_chat_safety_screening endpoint/purpose guard missing');
    if (!hasActiveMandatorySafetyLockThrow) errors.push('aiBudget.ts: active !MANDATORY_SAFETY_AI_ACTIVATED -> MandatorySafetyAiDisabledError lock missing');
    if (!hasOptionalOnlyOpenAiFallback) errors.push('aiBudget.ts: OpenAI fallback must be restricted exclusively to optional_consent_required mode');
  }

  // 4. Inspect src/server/safetyService.ts
  const safetyFn = findTopLevelFunction(parsedSafety.sourceFile, 'assessSafetyMessage');
  if (!safetyFn || !safetyFn.body) {
    errors.push('safetyService.ts: assessSafetyMessage missing');
  } else {
    let lockPos = -1;
    let clientPos = -1;
    walkActiveCode(safetyFn.body, (node) => {
      if (ts.isIfStatement(node) && !isStaticallyFalseCondition(node.expression)) {
        const cond = node.expression.getText(parsedSafety.sourceFile).replace(/\s+/g, '');
        const thenText = node.thenStatement.getText(parsedSafety.sourceFile);
        if (cond === '!MANDATORY_SAFETY_AI_ACTIVATED' && thenText.includes('503') && thenText.includes('safety_screening_unavailable')) {
          if (lockPos < 0) lockPos = node.getStart(parsedSafety.sourceFile);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'createMandatorySafetyAI') {
        if (clientPos < 0) clientPos = node.getStart(parsedSafety.sourceFile);
      }
    });
    if (lockPos < 0 || (clientPos >= 0 && lockPos > clientPos)) {
      errors.push('safetyService.ts: active !MANDATORY_SAFETY_AI_ACTIVATED -> 503 safety_screening_unavailable guard must execute before createMandatorySafetyAI()');
    }
  }

  // 5. Verify router discovery & unmounted router fail-closed, one-way middleware mount checks,
  //    and two-way endpoint route parity across `/api/*`, `/internal/*`, and `/vertraege/*`.
  if (routerDeclarationsByFile.size === 0) {
    errors.push('router discovery found 0 Express routers under src/server/** (fail-closed)');
  } else {
    for (const [relPath, decls] of routerDeclarationsByFile.entries()) {
      for (const decl of decls) {
        const prefixes = mountsByDeclId.get(decl.id);
        if (!prefixes || prefixes.size === 0) {
          errors.push(`${relPath}: router "${decl.name}" has no resolved static app.use(prefix, ...) mount in server.ts (fail-closed)`);
        }
      }
    }
  }

  // One-way protected-namespace security check on middlewareMounts (NEVER clears stale endpoint policy entries!)
  for (const mw of middlewareMounts) {
    const c = mw.classified;
    if (c.kind === 'unsupported') {
      errors.push(`${mw.fileName}: unsupported Express 5 middleware mount path "${mw.full}" (${c.reason}) fails closed`);
    } else if (c.kind !== 'static' && c.touchesProtectedNamespace) {
      errors.push(`${mw.fileName}: parameterized/wildcard middleware mount "${mw.full}" in protected namespace fails closed`);
    }
  }

  const policySignatures = extractDynamicParamSignaturesFromRoutePolicy(parsedPolicy.sourceFile, errors);
  const protectedNonApiPolicySignatures = extractProtectedNonApiParamSignaturesFromRoutePolicy(parsedPolicy.sourceFile, errors);
  const discoveredParamApiRoutes = [];
  const discoveredParamNonApiProtectedRoutes = [];

  for (const ep of endpointRoutes) {
    const c = ep.classified;
    if (c.kind === 'unsupported') {
      errors.push(`${ep.fileName}: unsupported Express 5 endpoint route "${ep.full}" (${c.reason}) fails closed`);
      continue;
    }
    if (c.kind === 'wildcard' || c.kind === 'optional_param') {
      if (c.touchesProtectedNamespace) {
        errors.push(`${ep.fileName}: undeclared Express 5 wildcard/optional-brace route "${ep.full}" in protected namespace fails closed`);
      }
      continue;
    }
    if (c.kind === 'param') {
      if (ep.full.startsWith('/api/')) {
        discoveredParamApiRoutes.push({ fileName: ep.fileName, full: ep.full });
      } else if (ep.full.startsWith('/internal/') || ep.full.startsWith('/vertraege/')) {
        discoveredParamNonApiProtectedRoutes.push({ fileName: ep.fileName, full: ep.full });
      }
    }
  }

  const discoveredApiSignatures = new Set();
  for (const item of discoveredParamApiRoutes) {
    const sig = parseRoutePatternSignature(item.full);
    discoveredApiSignatures.add(sig);
    if (!policySignatures.has(sig)) {
      errors.push(`routePolicy.ts: missing DYNAMIC_PARAM_ROUTE_PATTERNS entry for parameterized route "${item.full}" (${item.fileName})`);
    }
  }
  for (const policySig of policySignatures) {
    if (!discoveredApiSignatures.has(policySig)) {
      errors.push(`routePolicy.ts: stale DYNAMIC_PARAM_ROUTE_PATTERNS entry (${policySig}) has no matching Express route`);
    }
  }

  const discoveredNonApiSignatures = new Set();
  for (const item of discoveredParamNonApiProtectedRoutes) {
    const sig = parseProtectedNonApiSignature(item.full);
    if (sig) discoveredNonApiSignatures.add(sig);
    if (!sig || !protectedNonApiPolicySignatures.has(sig)) {
      errors.push(`routePolicy.ts: undeclared parameterized protected-namespace route "${item.full}" (${item.fileName})`);
    }
  }
  for (const policySig of protectedNonApiPolicySignatures) {
    if (!discoveredNonApiSignatures.has(policySig)) {
      errors.push(`routePolicy.ts: stale PROTECTED_NON_API_PARAM_ROUTES entry (${policySig}) has no matching Express route`);
    }
  }

  return [...new Set(errors)];
}

/**
 * Shared canonical route resolver backed by the exact same `extractCanonicalAppModel()`
 * engine as `inspectAiRoutePolicyBoundary()` (F4-ADV-05: zero divergence).
 */
export function resolveCanonicalRouterRoutes({ server, routerFiles = {} }) {
  const model = extractCanonicalAppModel({ server, routerFiles });
  const routes = model.endpointRoutes.map((ep) => ep.full);
  return { routes, errors: [...new Set(model.errors)] };
}

/**
 * Condition A1: Recursively collects EVERY non-test source file under `src/server/**`
 * with zero source-text regex pre-filtering. Fails closed if `src/server/` is missing
 * or cannot be traversed.
 */
export function collectRouterFilesForAudit(rootDir = process.cwd()) {
  const map = {};
  const serverRoot = path.join(rootDir, 'src/server');
  if (!existsSync(serverRoot)) {
    throw new Error(`src/server: required server source directory is missing under "${rootDir}" (fail-closed)`);
  }

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'lib') continue;
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry)) continue;
      if (/\.(test|spec)\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry)) continue;
      const rel = path.relative(rootDir, full).replaceAll('\\', '/');
      map[rel] = readFileSync(full, 'utf8');
    }
  }

  walk(serverRoot);
  return map;
}

const REQUIRED_F4_CORE_FILES = [
  { key: 'server', rel: 'server.ts' },
  { key: 'route', rel: 'src/server/routes/aiPassgenauigkeit.ts' },
  { key: 'aiBudget', rel: 'src/server/aiBudget.ts' },
  { key: 'safetyService', rel: 'src/server/safetyService.ts' },
  { key: 'routePolicy', rel: 'src/server/routePolicy.ts' },
];

export function runRoutePolicyBoundaryAudit(rootDir = process.cwd()) {
  const errors = [];
  const loaded = {};
  for (const item of REQUIRED_F4_CORE_FILES) {
    const abs = path.join(rootDir, item.rel);
    if (!existsSync(abs)) {
      errors.push(`${item.rel}: required core boundary file is missing (fail-closed)`);
      continue;
    }
    try {
      loaded[item.key] = readFileSync(abs, 'utf8');
    } catch (err) {
      errors.push(`${item.rel}: unable to read required core file (${err instanceof Error ? err.message : String(err)}) (fail-closed)`);
    }
  }
  let routerFiles = null;
  try {
    routerFiles = collectRouterFilesForAudit(rootDir);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  if (errors.length > 0) {
    return errors;
  }
  return inspectAiRoutePolicyBoundary({
    server: loaded.server,
    route: loaded.route,
    aiBudget: loaded.aiBudget,
    safetyService: loaded.safetyService,
    routePolicy: loaded.routePolicy,
    routerFiles,
  });
}

function runCli() {
  const errors = runRoutePolicyBoundaryAudit(process.cwd());
  if (errors.length) {
    logError(`AI passgenauigkeit & route policy boundary (AST): FAIL\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  logInfo('AI passgenauigkeit & route policy boundary (AST): PASS');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
