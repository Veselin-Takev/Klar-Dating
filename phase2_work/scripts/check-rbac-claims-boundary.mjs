/**
 * Static Security Gate: Server-Authoritative RBAC & `audit_logs` Route Boundary
 *
 * Enforced security invariants (TypeScript Compiler API AST inspection):
 * - `src/server/authorization.ts`: verifies `currentUserId(req)` returns only the
 *   validated `req.user?.uid` string or `null`; `loadFreshCustomClaims(req)` executes
 *   the exact `uid -> getAuth(getServerFirebaseApp()).getUser(uid) -> disabled -> raw
 *   -> pure normalization -> { ok: true, uid, claims }` chain without token merge,
 *   aliasing, or fail-open catch paths; `extractRoles(claims)` derives roles strictly
 *   from immutable `PRIVILEGED`/`VALID_ROLES` allowlists; `authorizeFreshRole`,
 *   `requireRole`, and `requireStrictAdminClaim` enforce strict branch ownership for
 *   `return true` and `next()` without `next`/`arguments` aliasing.
 * - `src/server/middleware/requireAuth.ts`: enforces active top-level Bearer parsing ->
 *   `verifyIdToken(idToken, true)` (no dead-branch verification) -> deletion-hold and
 *   session validation -> single authorized `return next()` exit and `req.user`/`req.session`
 *   binding after verification.
 * - `src/server/routes/auditLogs.ts`: enforces a module-wide read-only contract
 *   (GET-only single `Router()`, forbidding `set`/`update`/`delete`/`add`/`create`/
 *   `batch`/`runTransaction`/`recursiveDelete`/`bulkWriter` via dot, bracket,
 *   destructuring, alias, or reflective access).
 * - `server.ts`: verifies imported `requireAuth`/`requireRole` without local shadowing,
 *   exactly one guarded `app.use('/api/admin', requireAuth, requireRole(...),
 *   createAuditLogRouter(...))` mount, no direct `audit_logs` collection access, and
 *   no computed/aliased routes or unclassified sub-router mounts.
 * - `firestore.rules`: delegates to `inspectAuditLogsRuleBoundary`.
 *
 * Supported vs unsupported constructs (fail-closed):
 * - Enforces a narrow, explicit AST contract; unsupported aliasing, destructuring,
 *   computed paths, `arguments` indirection, or reflective mutation fail closed.
 *
 * Limitations & maintenance:
 * - This gate is NOT whole-program formal verification or complete interprocedural
 *   taint analysis across arbitrary imported helper modules.
 * - Intentional refactors to the authorization pipeline or server mount contract must
 *   update this gate and `check-rbac-claims-boundary.test.mjs` together.
 */
import { error as logError, log } from 'node:console';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { inspectAuditLogsRuleBoundary } from './check-audit-log-immutability.mjs';

const PRIVILEGED_ROLES = new Set([
  'moderator',
  'support',
  'trust_safety',
  'finance',
  'admin',
  'super_admin',
]);

const MUTATING_FIRESTORE_METHODS = new Set([
  'set',
  'update',
  'delete',
  'add',
  'create',
  'batch',
  'runTransaction',
  'recursiveDelete',
  'bulkWriter',
]);

const ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_IDENTIFIERS = new Set([
  'rejectEncodedRequestBodies',
]);

const ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_CALLS = new Set([
  'helmet',
]);

const ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_OWNERS = new Set([
  'diagnostics',
  'vite',
  'express',
]);

const EXPRESS_HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'all',
  'route',
]);

const AUDIT_LOG_ROUTE_PATTERN = /(^|\/)(audit-logs|compliance\/audit-logs)(\/|$)/i;

function parseTsStrict(fileName, source) {
  if (typeof source !== 'string') {
    return { sourceFile: null, error: `${fileName}: source must be a string` };
  }
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const parseDiagnostics = sourceFile.parseDiagnostics ?? [];
  if (parseDiagnostics.length > 0) {
    const first = parseDiagnostics[0];
    const msg = ts.flattenDiagnosticMessageText(first.messageText, ' ');
    return { sourceFile: null, error: `${fileName}: TypeScript parse error: ${msg}` };
  }
  return { sourceFile, error: null };
}

function walkAst(node, visitor) {
  if (!node) return;
  visitor(node);
  ts.forEachChild(node, (child) => walkAst(child, visitor));
}

function unwrapExpr(expr) {
  let current = expr;
  while (current) {
    if (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current)) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

const OBJECT_MUTATING_METHODS = new Set([
  'assign',
  'defineProperty',
  'defineProperties',
  'setPrototypeOf',
]);

function getStaticStringValue(expr) {
  const target = unwrapExpr(expr);
  if (!target) return null;
  if (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target)) {
    return target.text;
  }
  return null;
}

function resolveStaticStringExpr(expr, constStrings = null, depth = 0) {
  if (depth > 16) return null;
  const target = unwrapExpr(expr);
  if (!target) return null;
  if (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target)) {
    return target.text;
  }
  if (ts.isIdentifier(target) && constStrings && constStrings.has(target.text)) {
    return constStrings.get(target.text);
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveStaticStringExpr(target.left, constStrings, depth + 1);
    const right = resolveStaticStringExpr(target.right, constStrings, depth + 1);
    return left !== null && right !== null ? left + right : null;
  }
  if (ts.isTemplateExpression(target)) {
    let out = target.head.text;
    for (const span of target.templateSpans) {
      const part = resolveStaticStringExpr(span.expression, constStrings, depth + 1);
      if (part === null) return null;
      out += part + span.literal.text;
    }
    return out;
  }
  return null;
}

function getEffectiveParent(node) {
  let wrapped = node;
  while (wrapped.parent && (
    ts.isParenthesizedExpression(wrapped.parent)
    || ts.isAsExpression(wrapped.parent)
    || ts.isNonNullExpression(wrapped.parent)
  )) {
    wrapped = wrapped.parent;
  }
  return { wrapped, parent: wrapped.parent };
}

function findObjectOrReflectMutatorAccess(node) {
  if (ts.isPropertyAccessExpression(node)) {
    const targetObj = unwrapExpr(node.expression);
    const method = node.name.text;
    if (isIdentifierNamed(targetObj, 'Object') && OBJECT_MUTATING_METHODS.has(method)) {
      return `Object.${method}`;
    }
    if (isIdentifierNamed(targetObj, 'Reflect')) {
      return `Reflect.${method}`;
    }
  }
  if (ts.isElementAccessExpression(node)) {
    const targetObj = unwrapExpr(node.expression);
    const key = getStaticStringValue(node.argumentExpression);
    if (isIdentifierNamed(targetObj, 'Object') && key && OBJECT_MUTATING_METHODS.has(key)) {
      return `Object["${key}"]`;
    }
    if (isIdentifierNamed(targetObj, 'Reflect')) {
      return key ? `Reflect["${key}"]` : 'Reflect[...]';
    }
  }
  return null;
}

function isAssignmentOperator(kind) {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isUpdateUnaryOp(node) {
  return (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken);
}

function getRootIdentifierOfAccessChain(expr) {
  let current = unwrapExpr(expr);
  let steps = 0;
  while (current && steps < 16) {
    steps += 1;
    if (ts.isIdentifier(current)) return current.text;
    if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
      current = unwrapExpr(current.expression);
      continue;
    }
    return null;
  }
  return null;
}

function isBearerPrefixLengthExpr(arg) {
  const u = unwrapExpr(arg);
  if (!u) return false;
  if (ts.isNumericLiteral(u) && Number(u.text) === 7) return true;
  if (ts.isPropertyAccessExpression(u) && u.name.text === 'length'
    && getStaticStringValue(u.expression) === 'Bearer ') {
    return true;
  }
  return false;
}

function isBearerPrefixRegex(arg) {
  const u = unwrapExpr(arg);
  if (!u || !ts.isRegularExpressionLiteral(u)) return false;
  const raw = u.text;
  const lastSlash = raw.lastIndexOf('/');
  if (!raw.startsWith('/') || lastSlash <= 0) return false;
  const pattern = raw.slice(1, lastSlash);
  return /^\^Bearer(?:\\s\+|\\s| )$/i.test(pattern);
}

function isBearerTokenDerivation(expr, authHeaderVar) {
  let current = unwrapExpr(expr);
  let stripCount = 0;
  let steps = 0;
  while (current && steps < 8) {
    steps += 1;
    if (isIdentifierNamed(current, authHeaderVar)) {
      return stripCount === 1;
    }
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
      const method = current.expression.name.text;
      if (method === 'trim' && current.arguments.length === 0) {
        current = unwrapExpr(current.expression.expression);
        continue;
      }
      if ((method === 'slice' || method === 'substring')
        && current.arguments.length === 1
        && isBearerPrefixLengthExpr(current.arguments[0])) {
        stripCount += 1;
        current = unwrapExpr(current.expression.expression);
        continue;
      }
      if (method === 'replace'
        && current.arguments.length === 2
        && isBearerPrefixRegex(current.arguments[0])
        && getStaticStringValue(current.arguments[1]) === '') {
        stripCount += 1;
        current = unwrapExpr(current.expression.expression);
        continue;
      }
    }
    return false;
  }
  return false;
}

function conditionReferencesIdentifier(condExpr, identName) {
  let found = false;
  walkAst(condExpr, (n) => {
    if (isIdentifierValueRef(n) && n.text === identName) found = true;
  });
  return found;
}

function hasShortCircuitFalseAnd(expr) {
  const u = unwrapExpr(expr);
  if (!u) return false;
  if (isBooleanLiteral(u, false)) return true;
  if (ts.isPrefixUnaryExpression(u) && u.operator === ts.SyntaxKind.ExclamationToken
    && isBooleanLiteral(u.operand, true)) {
    return true;
  }
  if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return hasShortCircuitFalseAnd(u.left) || hasShortCircuitFalseAnd(u.right);
  }
  return false;
}

function deleteBindingNames(bindingName, scopeMap) {
  if (!bindingName) return;
  if (ts.isIdentifier(bindingName)) {
    scopeMap.delete(bindingName.text);
    return;
  }
  if (ts.isObjectBindingPattern(bindingName) || ts.isArrayBindingPattern(bindingName)) {
    for (const el of bindingName.elements) {
      if (ts.isBindingElement(el)) {
        deleteBindingNames(el.name, scopeMap);
      }
    }
  }
}

function isLexicalScopeNode(node) {
  return ts.isBlock(node)
    || ts.isFunctionLike(node)
    || ts.isCaseBlock(node)
    || ts.isForStatement(node)
    || ts.isForInStatement(node)
    || ts.isForOfStatement(node)
    || ts.isCatchClause(node);
}

function isExported(node) {
  return Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function hasAsyncModifier(node) {
  return Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
}

function findTopLevelFunction(sourceFile, name, { exportedOnly = false } = {}) {
  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) {
      if (!exportedOnly || isExported(stmt)) return stmt;
    }
  }
  return null;
}

function findTopLevelConstInit(sourceFile, name) {
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
        return decl.initializer;
      }
    }
  }
  return null;
}

function getSimpleParamName(param) {
  if (!param || !ts.isIdentifier(param.name)) return null;
  return param.name.text;
}

function isInsideTypeNode(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isTypeNode(cur) || ts.isTypeAliasDeclaration(cur) || ts.isInterfaceDeclaration(cur)) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function isIdentifierValueRef(node) {
  if (!ts.isIdentifier(node)) return false;
  if (isInsideTypeNode(node)) return false;
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isParameter(parent) && parent.name === node) return false;
  if (ts.isVariableDeclaration(parent) && parent.name === node) return false;
  if (ts.isFunctionDeclaration(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return false;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
  if (ts.isExportSpecifier(parent)) return false;
  if (ts.isLabeledStatement(parent) && parent.label === node) return false;
  return true;
}

function isIdentifierNamed(expr, name) {
  const target = unwrapExpr(expr);
  return Boolean(target && ts.isIdentifier(target) && target.text === name);
}

function isPropertyAccessOn(node, objectName, propName) {
  const target = unwrapExpr(node);
  if (!target) return false;
  if (ts.isPropertyAccessExpression(target)) {
    const obj = unwrapExpr(target.expression);
    return ts.isIdentifier(obj) && obj.text === objectName && target.name.text === propName;
  }
  if (ts.isElementAccessExpression(target)) {
    const obj = unwrapExpr(target.expression);
    const key = getStaticStringValue(target.argumentExpression);
    return ts.isIdentifier(obj) && obj.text === objectName && key === propName;
  }
  return false;
}

function isHasOwnCall(expr, objName, keyPredicate) {
  const target = unwrapExpr(expr);
  if (!target || !ts.isCallExpression(target)) return false;
  if (!isIdentifierNamed(target.expression, 'hasOwn')) return false;
  if (target.arguments.length !== 2) return false;
  if (!isIdentifierNamed(target.arguments[0], objName)) return false;
  return keyPredicate(unwrapExpr(target.arguments[1]));
}

function isTypeofStringCheck(expr, valuePredicate) {
  const target = unwrapExpr(expr);
  if (!target || !ts.isBinaryExpression(target)) return false;
  if (target.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false;
  const left = unwrapExpr(target.left);
  const right = unwrapExpr(target.right);
  return ts.isTypeOfExpression(left) && valuePredicate(unwrapExpr(left.expression))
    && getStaticStringValue(right) === 'string';
}

function getConstVarStatement(stmt) {
  if (!stmt || !ts.isVariableStatement(stmt)) return null;
  if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) return null;
  if (stmt.declarationList.declarations.length !== 1) return null;
  const decl = stmt.declarationList.declarations[0];
  if (!ts.isIdentifier(decl.name) || !decl.initializer) return null;
  return { name: decl.name.text, initializer: decl.initializer, decl };
}

function getObjectLiteralProps(objExpr) {
  const target = unwrapExpr(objExpr);
  if (!target || !ts.isObjectLiteralExpression(target)) return null;
  const map = new Map();
  for (const prop of target.properties) {
    if (ts.isSpreadAssignment(prop)) return null;
    if (ts.isPropertyAssignment(prop)) {
      const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
      if (!key) return null;
      map.set(key, prop.initializer);
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      map.set(prop.name.text, prop.name);
    } else {
      return null;
    }
  }
  return map;
}

function isNumericLiteral(expr, expected) {
  const target = unwrapExpr(expr);
  return Boolean(target && ts.isNumericLiteral(target) && Number(target.text) === expected);
}

function isBooleanLiteral(expr, expected) {
  const target = unwrapExpr(expr);
  return Boolean(target && target.kind === (expected ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword));
}

function isFailStatusObject(expr, expectedStatus) {
  const props = getObjectLiteralProps(expr);
  if (!props || props.size !== 2) return false;
  return isBooleanLiteral(props.get('ok'), false) && isNumericLiteral(props.get('status'), expectedStatus);
}

function hasResStatusCall(rootNode, statusCode, resName = 'res') {
  let found = false;
  walkAst(rootNode, (node) => {
    if (!ts.isCallExpression(node)) return;
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'status'
      && isIdentifierNamed(node.expression.expression, resName)
      && node.arguments.length >= 1 && isNumericLiteral(node.arguments[0], statusCode)) {
      found = true;
    }
  });
  return found;
}

function getStatementsOf(stmt) {
  if (!stmt) return [];
  if (ts.isBlock(stmt)) return [...stmt.statements];
  return [stmt];
}

function isAncestor(ancestor, node) {
  let cur = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

function isDirectAllowedReqForwarding(identNode) {
  const parent = identNode.parent;
  if (!parent || !ts.isCallExpression(parent)) return false;
  if (parent.arguments[0] !== identNode) return false;
  const callee = unwrapExpr(parent.expression);
  if (!ts.isIdentifier(callee)) return false;
  return callee.text === 'currentUserId'
    || callee.text === 'loadFreshCustomClaims'
    || callee.text === 'authorizeFreshRole';
}

function inspectCurrentUserIdAst(fn, violations) {
  if (!fn || !fn.body) {
    violations.push('authorization.ts: exported currentUserId(req) function missing');
    return;
  }
  if (hasAsyncModifier(fn)) {
    violations.push('authorization.ts: currentUserId(req) must be synchronous');
  }
  const reqParam = fn.parameters.length === 1 ? getSimpleParamName(fn.parameters[0]) : null;
  if (!reqParam) {
    violations.push('authorization.ts: currentUserId must accept a single non-destructured req parameter');
    return;
  }

  walkAst(fn.body, (node) => {
    if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node) || ts.isSpreadAssignment(node)) {
      violations.push('authorization.ts: currentUserId must not destructure or spread req');
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      violations.push('authorization.ts: currentUserId must not reassign bindings');
    }
    if (isIdentifierValueRef(node) && node.text === reqParam) {
      let cur = node.parent;
      while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur))) {
        cur = cur.parent;
      }
      const userAccess = cur && ts.isPropertyAccessExpression(cur) && cur.name.text === 'user' ? cur : null;
      const uidAccess = userAccess?.parent && ts.isPropertyAccessExpression(userAccess.parent)
        && userAccess.parent.name.text === 'uid' ? userAccess.parent : null;
      if (!uidAccess) {
        violations.push('authorization.ts: currentUserId may only read req.user?.uid (no aliasing, headers, body, query, session, or extra claim reads)');
      }
    }
  });

  const stmts = fn.body.statements;
  if (stmts.length !== 2) {
    violations.push('authorization.ts: currentUserId must follow the strict 2-statement const uid -> validated return structure');
    return;
  }

  // Statement 0: const uid = (req as ...).user?.uid;
  const uidDecl = getConstVarStatement(stmts[0]);
  const uidInit = uidDecl ? unwrapExpr(uidDecl.initializer) : null;
  const uidInitOk = Boolean(
    uidInit && ts.isPropertyAccessExpression(uidInit) && uidInit.name.text === 'uid'
    && ts.isPropertyAccessExpression(unwrapExpr(uidInit.expression))
    && unwrapExpr(uidInit.expression).name.text === 'user'
    && isIdentifierNamed(unwrapExpr(uidInit.expression).expression, reqParam),
  );
  if (!uidDecl || !uidInitOk) {
    violations.push('authorization.ts: currentUserId must bind const uid = req.user?.uid directly');
    return;
  }
  const uidVar = uidDecl.name;

  // Statement 1: return typeof uid === 'string' && uid.trim().length > 0 ? uid : null;
  const retStmt = stmts[1];
  const retExpr = ts.isReturnStatement(retStmt) && retStmt.expression ? unwrapExpr(retStmt.expression) : null;
  let returnOk = false;
  if (retExpr && ts.isConditionalExpression(retExpr)) {
    const cond = unwrapExpr(retExpr.condition);
    const whenTrue = unwrapExpr(retExpr.whenTrue);
    const whenFalse = unwrapExpr(retExpr.whenFalse);

    const condHasTypeofUid = Boolean(
      cond && ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      && isTypeofStringCheck(cond.left, (inner) => isIdentifierNamed(inner, uidVar)),
    );
    let condChecksTrimLen = false;
    if (cond && ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const right = unwrapExpr(cond.right);
      if (ts.isBinaryExpression(right) && right.operatorToken.kind === ts.SyntaxKind.GreaterThanToken
        && isNumericLiteral(right.right, 0)) {
        const lenExpr = unwrapExpr(right.left);
        if (ts.isPropertyAccessExpression(lenExpr) && lenExpr.name.text === 'length') {
          const trimCall = unwrapExpr(lenExpr.expression);
          if (ts.isCallExpression(trimCall) && ts.isPropertyAccessExpression(trimCall.expression)
            && isIdentifierNamed(trimCall.expression.expression, uidVar)
            && trimCall.expression.name.text === 'trim' && trimCall.arguments.length === 0) {
            condChecksTrimLen = true;
          }
        }
      }
    }

    returnOk = condHasTypeofUid
      && condChecksTrimLen
      && isIdentifierNamed(whenTrue, uidVar)
      && whenFalse?.kind === ts.SyntaxKind.NullKeyword;
  }

  if (!returnOk) {
    violations.push('authorization.ts: currentUserId must return validated uid variable or null (no constant, aliased, or fallback UID)');
  }
}

function inspectExtractRolesAst(sourceFile, violations) {
  // Verify top-level PRIVILEGED and VALID_ROLES allowlists are literal and exact.
  const privInit = findTopLevelConstInit(sourceFile, 'PRIVILEGED');
  const privArray = privInit ? unwrapExpr(privInit) : null;
  if (!privArray || !ts.isArrayLiteralExpression(privArray)) {
    violations.push('authorization.ts: PRIVILEGED role allowlist must be a literal array');
  } else {
    const items = privArray.elements.map((el) => getStaticStringValue(el));
    if (items.some((v) => v === null) || items.length !== PRIVILEGED_ROLES.size
      || !items.every((v) => PRIVILEGED_ROLES.has(v))) {
      violations.push('authorization.ts: PRIVILEGED must contain only the exact 6 recognized privileged KlarRole literals');
    }
  }

  const validInit = findTopLevelConstInit(sourceFile, 'VALID_ROLES');
  const validNew = validInit ? unwrapExpr(validInit) : null;
  let validRolesOk = false;
  if (validNew && ts.isNewExpression(validNew) && isIdentifierNamed(validNew.expression, 'Set')
    && validNew.arguments?.length === 1) {
    const arr = unwrapExpr(validNew.arguments[0]);
    if (ts.isArrayLiteralExpression(arr) && arr.elements.length === 2
      && getStaticStringValue(arr.elements[0]) === 'user'
      && ts.isSpreadElement(arr.elements[1]) && isIdentifierNamed(arr.elements[1].expression, 'PRIVILEGED')) {
      validRolesOk = true;
    }
  }
  if (!validRolesOk) {
    violations.push("authorization.ts: VALID_ROLES must be strictly new Set(['user', ...PRIVILEGED])");
  }

  const hasOwnInit = findTopLevelConstInit(sourceFile, 'hasOwn');
  let hasOwnOk = false;
  if (hasOwnInit) {
    walkAst(hasOwnInit, (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'call'
        && ts.isPropertyAccessExpression(n.expression.expression)
        && n.expression.expression.name.text === 'hasOwnProperty') {
        hasOwnOk = true;
      }
    });
  }
  if (!hasOwnOk) {
    violations.push('authorization.ts: hasOwn helper must delegate to Object.prototype.hasOwnProperty.call');
  }

  // Enforce immutability of VALID_ROLES and PRIVILEGED across the entire module (closes X7).
  walkAst(sourceFile, (node) => {
    if (!isIdentifierValueRef(node)) return;
    if (node.text === 'VALID_ROLES') {
      const parent = node.parent;
      const isReadOnlyHas = Boolean(
        parent && ts.isPropertyAccessExpression(parent) && parent.expression === node
        && parent.name.text === 'has'
        && parent.parent && ts.isCallExpression(parent.parent) && parent.parent.expression === parent,
      );
      if (!isReadOnlyHas) {
        violations.push('authorization.ts: VALID_ROLES allowlist must remain immutable (only VALID_ROLES.has(...) lookups permitted)');
      }
    } else if (node.text === 'PRIVILEGED') {
      const parent = node.parent;
      const isSpreadIntoValidRoles = Boolean(
        parent && ts.isSpreadElement(parent) && validNew && isAncestor(validNew, parent),
      );
      const isForOfIterable = Boolean(
        parent && ts.isForOfStatement(parent) && parent.expression === node,
      );
      if (!isSpreadIntoValidRoles && !isForOfIterable) {
        violations.push('authorization.ts: PRIVILEGED allowlist must remain immutable (no post-declaration mutation or aliasing)');
      }
    }
  });

  const fn = findTopLevelFunction(sourceFile, 'extractRoles');
  if (!fn || !fn.body) {
    violations.push('authorization.ts: extractRoles(claims) function missing');
    return;
  }
  const claimsParam = fn.parameters.length === 1 ? getSimpleParamName(fn.parameters[0]) : null;
  if (!claimsParam) {
    violations.push('authorization.ts: extractRoles must accept a single non-destructured claims parameter');
    return;
  }

  const stmts = fn.body.statements;
  const initDecl = getConstVarStatement(stmts[0]);
  const initExpr = initDecl ? unwrapExpr(initDecl.initializer) : null;
  const validEmptySetInit = Boolean(
    initDecl && initExpr && ts.isNewExpression(initExpr)
    && isIdentifierNamed(initExpr.expression, 'Set')
    && (!initExpr.arguments || initExpr.arguments.length === 0),
  );
  if (!validEmptySetInit) {
    violations.push('authorization.ts: extractRoles must initialize an empty role Set via const claimed = new Set()');
    return;
  }
  const claimedVar = initDecl.name;

  // Inspect entire extractRoles body for forbidden sources, unguarded .add() calls, and returns.
  let hasAdminBranch = false;
  let hasRoleBranch = false;
  let hasRolesArrayBranch = false;
  let hasPrivilegedLoopBranch = false;
  let validReturnCount = 0;

  walkAst(fn.body, (node) => {
    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      violations.push('authorization.ts: extractRoles must not mutate claims or reassign local bindings');
    }
    if (isUpdateUnaryOp(node)) {
      violations.push('authorization.ts: extractRoles must not use increment/decrement mutation operators');
    }
    if (ts.isDeleteExpression(node)) {
      violations.push('authorization.ts: extractRoles must not delete properties from claims');
    }
    if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) {
      violations.push('authorization.ts: extractRoles must not spread external values into roles');
    }
    if (isIdentifierValueRef(node) && (node.text === 'req' || node.text === 'process' || node.text === 'globalThis')) {
      violations.push(`authorization.ts: extractRoles must not reference "${node.text}"`);
    }
    const mutatorAccess = findObjectOrReflectMutatorAccess(node);
    if (mutatorAccess) {
      violations.push(`authorization.ts: extractRoles must not reference or invoke mutator "${mutatorAccess}"`);
    }
    if (isIdentifierValueRef(node) && node.text === claimsParam) {
      const { wrapped, parent } = getEffectiveParent(node);
      const isReadProp = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped,
      );
      const isHasOwnArg = Boolean(
        parent && ts.isCallExpression(parent)
        && isIdentifierNamed(parent.expression, 'hasOwn')
        && parent.arguments.length === 2
        && parent.arguments[0] === wrapped,
      );
      if (isReadProp) {
        const { wrapped: propWrapped, parent: propParent } = getEffectiveParent(parent);
        const isAllowedStrictEq = Boolean(
          propParent && ts.isBinaryExpression(propParent)
          && propParent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken,
        );
        const isAllowedTypeof = Boolean(propParent && ts.isTypeOfExpression(propParent));
        const isAllowedForOf = Boolean(
          propParent && ts.isForOfStatement(propParent) && propParent.expression === propWrapped,
        );
        const isAllowedReadOnlyCall = Boolean(
          propParent && ts.isCallExpression(propParent) && propParent.arguments.length === 1
          && propParent.arguments[0] === propWrapped
          && (
            isPropertyAccessOn(propParent.expression, 'Array', 'isArray')
            || isPropertyAccessOn(propParent.expression, 'VALID_ROLES', 'has')
            || isPropertyAccessOn(propParent.expression, claimedVar, 'add')
          ),
        );
        if (!isAllowedStrictEq && !isAllowedTypeof && !isAllowedForOf && !isAllowedReadOnlyCall) {
          violations.push(`authorization.ts: extractRoles must not mutate, alias, or escape nested properties of "${claimsParam}" (read-only allowlist enforced)`);
        }
      } else if (!isHasOwnArg) {
        violations.push(`authorization.ts: extractRoles must not mutate or pass "${claimsParam}" to arbitrary or aliased calls`);
      }
    }
    if (ts.isReturnStatement(node)) {
      if (!node.expression || !isIdentifierNamed(node.expression, claimedVar)) {
        violations.push('authorization.ts: extractRoles may only return the validated claimed Set');
      } else {
        validReturnCount += 1;
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && isIdentifierNamed(node.expression.expression, claimedVar) && node.expression.name.text === 'add') {
      if (node.arguments.length !== 1) {
        violations.push('authorization.ts: extractRoles claimed.add(...) must take a single validated role');
        return;
      }
      const addArg = unwrapExpr(node.arguments[0]);

      // Find nearest enclosing IfStatement where this call is in thenStatement (not elseStatement).
      let cur = node.parent;
      let enclosingIf = null;
      while (cur && cur !== fn.body) {
        if (ts.isIfStatement(cur)) {
          if (isAncestor(cur.thenStatement, node)) {
            enclosingIf = cur;
          }
          break;
        }
        cur = cur.parent;
      }
      if (!enclosingIf) {
        violations.push('authorization.ts: extractRoles contains unguarded claimed.add(...) outside an authorization if-branch');
        return;
      }

      const cond = unwrapExpr(enclosingIf.expression);
      const isAnd = (e) => {
        const u = unwrapExpr(e);
        return u && ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
      };
      const flattenAnd = (e) => {
        const u = unwrapExpr(e);
        if (isAnd(u)) return [...flattenAnd(u.left), ...flattenAnd(u.right)];
        return [u];
      };
      const clauses = flattenAnd(cond);

      // Shape 1: if (hasOwn(claims, 'admin') && claims['admin'] === true) claimed.add('admin');
      if (getStaticStringValue(addArg) === 'admin') {
        const ok = clauses.length === 2
          && isHasOwnCall(clauses[0], claimsParam, (k) => getStaticStringValue(k) === 'admin')
          && ts.isBinaryExpression(clauses[1]) && clauses[1].operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
          && isPropertyAccessOn(clauses[1].left, claimsParam, 'admin')
          && isBooleanLiteral(clauses[1].right, true);
        if (ok) { hasAdminBranch = true; return; }
      }

      // Shape 2: if (hasOwn(claims, 'role') && typeof claims['role'] === 'string' && VALID_ROLES.has(claims['role'])) claimed.add(claims['role']);
      if (isPropertyAccessOn(addArg, claimsParam, 'role')) {
        const ok = clauses.length === 3
          && isHasOwnCall(clauses[0], claimsParam, (k) => getStaticStringValue(k) === 'role')
          && isTypeofStringCheck(clauses[1], (v) => isPropertyAccessOn(v, claimsParam, 'role'))
          && ts.isCallExpression(clauses[2]) && ts.isPropertyAccessExpression(clauses[2].expression)
          && isIdentifierNamed(clauses[2].expression.expression, 'VALID_ROLES') && clauses[2].expression.name.text === 'has'
          && clauses[2].arguments.length === 1 && isPropertyAccessOn(clauses[2].arguments[0], claimsParam, 'role');
        if (ok) { hasRoleBranch = true; return; }
      }

      // Shape 3 & 4: loop variable inside for..of
      if (ts.isIdentifier(addArg)) {
        const loopVar = addArg.text;
        let forOf = enclosingIf.parent;
        while (forOf && forOf !== fn.body && !ts.isForOfStatement(forOf)) forOf = forOf.parent;
        if (forOf && ts.isForOfStatement(forOf) && ts.isVariableDeclarationList(forOf.initializer)
          && forOf.initializer.declarations.length === 1
          && ts.isIdentifier(forOf.initializer.declarations[0].name)
          && forOf.initializer.declarations[0].name.text === loopVar) {
          // Shape 3: for (const r of claims['roles']) inside if (hasOwn(claims, 'roles') && Array.isArray(claims['roles']))
          if (isPropertyAccessOn(forOf.expression, claimsParam, 'roles')) {
            let outerIf = forOf.parent;
            while (outerIf && outerIf !== fn.body && !ts.isIfStatement(outerIf)) outerIf = outerIf.parent;
            const outerClauses = outerIf && isAncestor(outerIf.thenStatement, forOf) ? flattenAnd(outerIf.expression) : [];
            const outerOk = outerClauses.length === 2
              && isHasOwnCall(outerClauses[0], claimsParam, (k) => getStaticStringValue(k) === 'roles')
              && ts.isCallExpression(outerClauses[1]) && ts.isPropertyAccessExpression(outerClauses[1].expression)
              && isIdentifierNamed(outerClauses[1].expression.expression, 'Array') && outerClauses[1].expression.name.text === 'isArray'
              && outerClauses[1].arguments.length === 1 && isPropertyAccessOn(outerClauses[1].arguments[0], claimsParam, 'roles');
            const innerOk = clauses.length === 2
              && isTypeofStringCheck(clauses[0], (v) => isIdentifierNamed(v, loopVar))
              && ts.isCallExpression(clauses[1]) && ts.isPropertyAccessExpression(clauses[1].expression)
              && isIdentifierNamed(clauses[1].expression.expression, 'VALID_ROLES') && clauses[1].expression.name.text === 'has'
              && clauses[1].arguments.length === 1 && isIdentifierNamed(clauses[1].arguments[0], loopVar);
            if (outerOk && innerOk) { hasRolesArrayBranch = true; return; }
          }

          // Shape 4: for (const r of PRIVILEGED) if (hasOwn(claims, r) && claims[r] === true) claimed.add(r);
          if (isIdentifierNamed(forOf.expression, 'PRIVILEGED')) {
            const innerOk = clauses.length === 2
              && isHasOwnCall(clauses[0], claimsParam, (k) => isIdentifierNamed(k, loopVar))
              && ts.isBinaryExpression(clauses[1]) && clauses[1].operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
              && ts.isElementAccessExpression(unwrapExpr(clauses[1].left))
              && isIdentifierNamed(unwrapExpr(clauses[1].left).expression, claimsParam)
              && isIdentifierNamed(unwrapExpr(clauses[1].left).argumentExpression, loopVar)
              && isBooleanLiteral(clauses[1].right, true);
            if (innerOk) { hasPrivilegedLoopBranch = true; return; }
          }
        }
      }

      violations.push('authorization.ts: extractRoles contains unverified or dynamic role insertion in claimed.add(...)');
    }
  });

  if (!hasAdminBranch || !hasRoleBranch || !hasRolesArrayBranch || !hasPrivilegedLoopBranch) {
    violations.push('authorization.ts: extractRoles must derive roles strictly from validated fresh claims allowlist branches');
  }
  if (validReturnCount !== 1) {
    violations.push('authorization.ts: extractRoles must return the claimed Set exactly once');
  }
}

function inspectLoadFreshCustomClaimsAst(fn, violations) {
  if (!fn || !fn.body || !hasAsyncModifier(fn)) {
    violations.push('authorization.ts: exported async loadFreshCustomClaims(req) missing');
    return null;
  }
  const reqParam = fn.parameters.length === 1 ? getSimpleParamName(fn.parameters[0]) : null;
  if (!reqParam) {
    violations.push('authorization.ts: loadFreshCustomClaims must accept a single non-destructured req parameter');
    return null;
  }

  // Reject spread merges, destructuring, Object.assign, reflective/object mutation, and variable reassignments.
  walkAst(fn.body, (node) => {
    if (ts.isSpreadAssignment(node)) {
      violations.push('authorization.ts: loadFreshCustomClaims must not spread-merge external or token claims');
    }
    if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      violations.push('authorization.ts: loadFreshCustomClaims must not destructure objects or request state');
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const targetObj = unwrapExpr(node.expression.expression);
      const method = node.expression.name.text;
      if (isIdentifierNamed(targetObj, 'Object') && (method === 'assign' || method === 'defineProperty' || method === 'defineProperties' || method === 'setPrototypeOf')) {
        violations.push(`authorization.ts: loadFreshCustomClaims must not mutate claims with Object.${method}`);
      }
      if (isIdentifierNamed(targetObj, 'Reflect')) {
        violations.push(`authorization.ts: loadFreshCustomClaims must not invoke Reflect.${method}`);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      violations.push('authorization.ts: loadFreshCustomClaims must not reassign local bindings');
    }
  });

  const stmts = fn.body.statements;
  if (stmts.length !== 3) {
    violations.push('authorization.ts: loadFreshCustomClaims must follow the strict 3-statement uid -> guard -> try/catch structure');
    return reqParam;
  }

  // Statement 0: const uid = currentUserId(req);
  const uidDecl = getConstVarStatement(stmts[0]);
  const uidInit = uidDecl ? unwrapExpr(uidDecl.initializer) : null;
  const uidCallsCurrent = Boolean(
    uidInit && ts.isCallExpression(uidInit) && isIdentifierNamed(uidInit.expression, 'currentUserId')
    && uidInit.arguments.length === 1 && isIdentifierNamed(uidInit.arguments[0], reqParam),
  );
  if (!uidDecl || !uidCallsCurrent) {
    violations.push('authorization.ts: loadFreshCustomClaims must bind const uid = currentUserId(req) as its first statement');
    return reqParam;
  }
  const uidVar = uidDecl.name;

  // Statement 1: if (!uid) return { ok: false, status: 401 };
  const uidGuard = stmts[1];
  const uidGuardCond = ts.isIfStatement(uidGuard) ? unwrapExpr(uidGuard.expression) : null;
  const uidGuardBody = ts.isIfStatement(uidGuard) ? getStatementsOf(uidGuard.thenStatement) : [];
  const uidGuardOk = Boolean(
    uidGuardCond && ts.isPrefixUnaryExpression(uidGuardCond)
    && uidGuardCond.operator === ts.SyntaxKind.ExclamationToken
    && isIdentifierNamed(uidGuardCond.operand, uidVar)
    && uidGuardBody.length === 1 && ts.isReturnStatement(uidGuardBody[0])
    && isFailStatusObject(uidGuardBody[0].expression, 401)
    && !uidGuard.elseStatement,
  );
  if (!uidGuardOk) {
    violations.push('authorization.ts: loadFreshCustomClaims must fail closed with 401 when !uid');
  }

  // Statement 2: try { ... } catch (err) { ... }
  const tryStmt = stmts[2];
  if (!ts.isTryStatement(tryStmt) || !tryStmt.catchClause) {
    violations.push('authorization.ts: loadFreshCustomClaims must wrap Firebase Admin getUser(uid) in try/catch');
    return reqParam;
  }

  const tryStmts = tryStmt.tryBlock.statements;
  if (tryStmts.length !== 5) {
    violations.push('authorization.ts: loadFreshCustomClaims try block must follow exact getUser -> disabled -> raw -> normalize -> return sequence');
  } else {
    // 2.0: const record = await getAuth(getServerFirebaseApp()).getUser(uid);
    const recDecl = getConstVarStatement(tryStmts[0]);
    const recAwait = recDecl ? unwrapExpr(recDecl.initializer) : null;
    let recOk = false;
    if (recAwait && ts.isAwaitExpression(recAwait)) {
      const call = unwrapExpr(recAwait.expression);
      if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)
        && call.expression.name.text === 'getUser'
        && call.arguments.length === 1 && isIdentifierNamed(call.arguments[0], uidVar)) {
        const authCall = unwrapExpr(call.expression.expression);
        if (ts.isCallExpression(authCall) && isIdentifierNamed(authCall.expression, 'getAuth')
          && authCall.arguments.length === 1) {
          const appCall = unwrapExpr(authCall.arguments[0]);
          if (ts.isCallExpression(appCall) && isIdentifierNamed(appCall.expression, 'getServerFirebaseApp')
            && appCall.arguments.length === 0) {
            recOk = true;
          }
        }
      }
    }
    if (!recDecl || !recOk) {
      violations.push('authorization.ts: loadFreshCustomClaims must await getAuth(getServerFirebaseApp()).getUser(uid) bound to exact uid');
    } else {
      const recVar = recDecl.name;

      // 2.1: if (record.disabled === true) return { ok: false, status: 401 };
      const disStmt = tryStmts[1];
      const disCond = ts.isIfStatement(disStmt) ? unwrapExpr(disStmt.expression) : null;
      const disBody = ts.isIfStatement(disStmt) ? getStatementsOf(disStmt.thenStatement) : [];
      const disOk = Boolean(
        disCond && ts.isBinaryExpression(disCond) && disCond.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        && isPropertyAccessOn(disCond.left, recVar, 'disabled') && isBooleanLiteral(disCond.right, true)
        && disBody.length === 1 && ts.isReturnStatement(disBody[0]) && isFailStatusObject(disBody[0].expression, 401)
        && !disStmt.elseStatement,
      );
      if (!disOk) {
        violations.push('authorization.ts: loadFreshCustomClaims must reject disabled users (record.disabled === true -> 401)');
      }

      // 2.2: const raw = record.customClaims;
      const rawDecl = getConstVarStatement(tryStmts[2]);
      if (!rawDecl || !isPropertyAccessOn(rawDecl.initializer, recVar, 'customClaims')) {
        violations.push('authorization.ts: loadFreshCustomClaims must bind const raw = record.customClaims from exact getUser record');
      } else {
        const rawVar = rawDecl.name;

        // 2.3: const claims = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
        const claimsDecl = getConstVarStatement(tryStmts[3]);
        const claimsCond = claimsDecl ? unwrapExpr(claimsDecl.initializer) : null;
        let claimsOk = false;
        if (claimsCond && ts.isConditionalExpression(claimsCond)) {
          const whenTrue = unwrapExpr(claimsCond.whenTrue);
          const whenFalse = unwrapExpr(claimsCond.whenFalse);

          // Verify condition is strictly the pure 3-clause guard: raw && typeof raw === 'object' && !Array.isArray(raw)
          const flattenAnd = (e) => {
            const u = unwrapExpr(e);
            if (u && ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
              return [...flattenAnd(u.left), ...flattenAnd(u.right)];
            }
            return [u];
          };
          const clauses = flattenAnd(claimsCond.condition);
          const clause0Ok = clauses.length === 3 && isIdentifierNamed(clauses[0], rawVar);
          const clause1Ok = clauses.length === 3 && ts.isBinaryExpression(clauses[1])
            && clauses[1].operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
            && ts.isTypeOfExpression(unwrapExpr(clauses[1].left))
            && isIdentifierNamed(unwrapExpr(clauses[1].left).expression, rawVar)
            && getStaticStringValue(clauses[1].right) === 'object';
          const clause2Ok = clauses.length === 3 && ts.isPrefixUnaryExpression(clauses[2])
            && clauses[2].operator === ts.SyntaxKind.ExclamationToken
            && ts.isCallExpression(unwrapExpr(clauses[2].operand))
            && ts.isPropertyAccessExpression(unwrapExpr(clauses[2].operand).expression)
            && isIdentifierNamed(unwrapExpr(clauses[2].operand).expression.expression, 'Array')
            && unwrapExpr(clauses[2].operand).expression.name.text === 'isArray'
            && unwrapExpr(clauses[2].operand).arguments.length === 1
            && isIdentifierNamed(unwrapExpr(clauses[2].operand).arguments[0], rawVar);

          claimsOk = clause0Ok && clause1Ok && clause2Ok
            && isIdentifierNamed(whenTrue, rawVar)
            && ts.isObjectLiteralExpression(whenFalse) && whenFalse.properties.length === 0;
        }
        if (!claimsDecl || !claimsOk) {
          violations.push('authorization.ts: loadFreshCustomClaims must normalize raw record.customClaims with pure guard (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})');
        } else {
          const claimsVar = claimsDecl.name;

          // 2.4: return { ok: true, uid, claims };
          const retStmt = tryStmts[4];
          const retProps = ts.isReturnStatement(retStmt) && retStmt.expression ? getObjectLiteralProps(retStmt.expression) : null;
          const retOk = Boolean(
            retProps && retProps.size === 3
            && isBooleanLiteral(retProps.get('ok'), true)
            && isIdentifierNamed(retProps.get('uid'), uidVar)
            && isIdentifierNamed(retProps.get('claims'), claimsVar),
          );
          if (!retOk) {
            violations.push('authorization.ts: loadFreshCustomClaims must return exact { ok: true, uid, claims } bound to getUser record');
          }
        }
      }
    }
  }

  // Catch block must never fail open (ok: true), must classify invalid user as 401 and logSafeFailure -> 503.
  const catchBlock = tryStmt.catchClause.block;
  let catchReturns401 = false;
  let catchReturns503 = false;
  let catchLogsSafeFailure = false;
  let catchInvalidReturn = false;

  walkAst(catchBlock, (node) => {
    if (ts.isReturnStatement(node)) {
      if (isFailStatusObject(node.expression, 401)) catchReturns401 = true;
      else if (isFailStatusObject(node.expression, 503)) catchReturns503 = true;
      else catchInvalidReturn = true;
    }
    if (ts.isCallExpression(node) && isIdentifierNamed(node.expression, 'logSafeFailure')) {
      catchLogsSafeFailure = true;
    }
  });

  if (catchInvalidReturn) {
    violations.push('authorization.ts: loadFreshCustomClaims catch block must never fail open or return unexpected payloads');
  }
  if (!catchReturns401 || !catchReturns503 || !catchLogsSafeFailure) {
    violations.push('authorization.ts: loadFreshCustomClaims catch block must map invalid user to 401 and Auth SDK failures to 503 with logSafeFailure');
  }

  return reqParam;
}

function isAllowedRolePredicateLeaf(expr, rolesParam, claimedVar) {
  const target = unwrapExpr(expr);
  if (!target || !ts.isCallExpression(target) || !ts.isPropertyAccessExpression(target.expression)) return false;

  // Case A: claimed.has('super_admin')
  if (isIdentifierNamed(target.expression.expression, claimedVar) && target.expression.name.text === 'has'
    && target.arguments.length === 1 && getStaticStringValue(target.arguments[0]) === 'super_admin') {
    return true;
  }

  // Case B: roles.some(r => claimed.has(r))
  if (isIdentifierNamed(target.expression.expression, rolesParam) && target.expression.name.text === 'some'
    && target.arguments.length === 1) {
    const cb = unwrapExpr(target.arguments[0]);
    if (ts.isArrowFunction(cb) && cb.parameters.length === 1) {
      const rParam = getSimpleParamName(cb.parameters[0]);
      if (!rParam) return false;
      const bodyExpr = ts.isBlock(cb.body)
        ? (cb.body.statements.length === 1 && ts.isReturnStatement(cb.body.statements[0]) ? unwrapExpr(cb.body.statements[0].expression) : null)
        : unwrapExpr(cb.body);
      if (bodyExpr && ts.isCallExpression(bodyExpr) && ts.isPropertyAccessExpression(bodyExpr.expression)
        && isIdentifierNamed(bodyExpr.expression.expression, claimedVar) && bodyExpr.expression.name.text === 'has'
        && bodyExpr.arguments.length === 1 && isIdentifierNamed(bodyExpr.arguments[0], rParam)) {
        return true;
      }
    }
  }

  return false;
}

function isStrictRolePredicate(expr, rolesParam, claimedVar) {
  const target = unwrapExpr(expr);
  if (!target) return false;
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
    return isStrictRolePredicate(target.left, rolesParam, claimedVar)
      && isStrictRolePredicate(target.right, rolesParam, claimedVar);
  }
  return isAllowedRolePredicateLeaf(target, rolesParam, claimedVar);
}

function inspectAuthorizeFreshRoleAst(fn, violations) {
  if (!fn || !fn.body || !hasAsyncModifier(fn)) {
    violations.push('authorization.ts: exported async authorizeFreshRole missing');
    return null;
  }
  if (fn.parameters.length !== 3) {
    violations.push('authorization.ts: authorizeFreshRole must accept (req, res, roles)');
    return null;
  }
  const reqParam = getSimpleParamName(fn.parameters[0]);
  const resParam = getSimpleParamName(fn.parameters[1]);
  const rolesParam = getSimpleParamName(fn.parameters[2]);
  if (!reqParam || !resParam || !rolesParam) {
    violations.push('authorization.ts: authorizeFreshRole parameters must be simple identifiers');
    return null;
  }

  const stmts = fn.body.statements;
  if (stmts.length < 5) {
    violations.push('authorization.ts: authorizeFreshRole must follow strict loadFreshCustomClaims -> !ok -> extractRoles -> predicate -> 403/false flow');
    return reqParam;
  }

  // Statement 0: const lookup = await loadFreshCustomClaims(req); (prevents any early return true before lookup)
  const lookupDecl = getConstVarStatement(stmts[0]);
  const lookupAwait = lookupDecl ? unwrapExpr(lookupDecl.initializer) : null;
  const lookupOk = Boolean(
    lookupAwait && ts.isAwaitExpression(lookupAwait)
    && ts.isCallExpression(unwrapExpr(lookupAwait.expression))
    && isIdentifierNamed(unwrapExpr(lookupAwait.expression).expression, 'loadFreshCustomClaims')
    && unwrapExpr(lookupAwait.expression).arguments.length === 1
    && isIdentifierNamed(unwrapExpr(lookupAwait.expression).arguments[0], reqParam),
  );
  if (!lookupDecl || !lookupOk) {
    violations.push('authorization.ts: authorizeFreshRole must await loadFreshCustomClaims(req) as its very first statement');
    return reqParam;
  }
  const lookupVar = lookupDecl.name;

  // Statement 1: if (!lookup.ok) { ... return false; }
  const notOkStmt = stmts[1];
  const notOkCond = ts.isIfStatement(notOkStmt) ? unwrapExpr(notOkStmt.expression) : null;
  const notOkBody = ts.isIfStatement(notOkStmt) ? getStatementsOf(notOkStmt.thenStatement) : [];
  const lastNotOk = notOkBody[notOkBody.length - 1];
  const notOkValid = Boolean(
    notOkCond && ts.isPrefixUnaryExpression(notOkCond)
    && notOkCond.operator === ts.SyntaxKind.ExclamationToken
    && isPropertyAccessOn(notOkCond.operand, lookupVar, 'ok')
    && lastNotOk && ts.isReturnStatement(lastNotOk) && isBooleanLiteral(lastNotOk.expression, false)
    && !notOkStmt.elseStatement,
  );
  if (!notOkValid) {
    violations.push('authorization.ts: authorizeFreshRole must unconditionally return false when !lookup.ok');
  }

  // Statement 2: const claimed = extractRoles(lookup.claims);
  const claimedDecl = getConstVarStatement(stmts[2]);
  const claimedInit = claimedDecl ? unwrapExpr(claimedDecl.initializer) : null;
  const claimedOk = Boolean(
    claimedInit && ts.isCallExpression(claimedInit) && isIdentifierNamed(claimedInit.expression, 'extractRoles')
    && claimedInit.arguments.length === 1 && isPropertyAccessOn(claimedInit.arguments[0], lookupVar, 'claims'),
  );
  if (!claimedDecl || !claimedOk) {
    violations.push('authorization.ts: authorizeFreshRole must bind const claimed = extractRoles(lookup.claims)');
    return reqParam;
  }
  const claimedVar = claimedDecl.name;

  // Statement 3: if (roles.some(r => claimed.has(r)) || claimed.has('super_admin')) return true;
  const predStmt = stmts[3];
  const predBody = ts.isIfStatement(predStmt) ? getStatementsOf(predStmt.thenStatement) : [];
  const predOk = Boolean(
    ts.isIfStatement(predStmt) && !predStmt.elseStatement
    && isStrictRolePredicate(predStmt.expression, rolesParam, claimedVar)
    && predBody.length === 1 && ts.isReturnStatement(predBody[0]) && isBooleanLiteral(predBody[0].expression, true),
  );
  if (!predOk) {
    violations.push('authorization.ts: authorizeFreshRole predicate must check only roles.some(r => claimed.has(r)) / claimed.has("super_admin") without tautologies');
  }

  // Ensure ZERO other `return true` statements exist anywhere in authorizeFreshRole.
  let trueReturnCount = 0;
  walkAst(fn.body, (node) => {
    if (ts.isReturnStatement(node) && isBooleanLiteral(node.expression, true)) {
      trueReturnCount += 1;
    }
  });
  if (trueReturnCount !== 1) {
    violations.push('authorization.ts: authorizeFreshRole must contain exactly one guarded return true statement');
  }

  // Remaining statements must send 403 and end with return false.
  const tailStmts = stmts.slice(4);
  const sends403 = tailStmts.some((s) => hasResStatusCall(s, 403, resParam));
  const lastStmt = tailStmts[tailStmts.length - 1];
  const endsFalse = Boolean(lastStmt && ts.isReturnStatement(lastStmt) && isBooleanLiteral(lastStmt.expression, false));
  if (!sends403 || !endsFalse) {
    violations.push('authorization.ts: authorizeFreshRole must respond with 403 and return false on denial');
  }

  return reqParam;
}

function verifyStrictNextOwnership(middlewareBody, nextParam, fnLabel, isAuthorizedZeroArgNext, violations) {
  let authorizedZeroArgNextCount = 0;

  walkAst(middlewareBody, (node) => {
    if (isIdentifierValueRef(node) && (node.text === 'arguments' || node.text === 'eval' || node.text === 'Function')) {
      violations.push(`authorization.ts: ${fnLabel} must not use "${node.text}" (indirect middleware continuation is forbidden)`);
      return;
    }
    if (isIdentifierValueRef(node) && node.text === nextParam) {
      const parent = node.parent;
      const isDirectCallCallee = Boolean(parent && ts.isCallExpression(parent) && parent.expression === node);
      if (!isDirectCallCallee) {
        violations.push(`authorization.ts: ${fnLabel} must not alias, reassign, or pass "${nextParam}" as a value`);
        return;
      }
      if (parent.arguments.length === 0) {
        if (isAuthorizedZeroArgNext(parent)) {
          authorizedZeroArgNextCount += 1;
        } else {
          violations.push(`authorization.ts: ${fnLabel} calls ${nextParam}() outside the authorized branch`);
        }
      } else if (parent.arguments.length === 1) {
        // Only allow next(err) inside a catch (err) clause wrapping an authorized try { next(); }.
        let catchClause = parent.parent;
        while (catchClause && catchClause !== middlewareBody && !ts.isCatchClause(catchClause)) {
          catchClause = catchClause.parent;
        }
        const errName = catchClause?.variableDeclaration && ts.isIdentifier(catchClause.variableDeclaration.name)
          ? catchClause.variableDeclaration.name.text : null;
        const tryStmt = catchClause?.parent && ts.isTryStatement(catchClause.parent) ? catchClause.parent : null;
        let tryHasAuthorizedNext = false;
        if (tryStmt) {
          walkAst(tryStmt.tryBlock, (inner) => {
            if (ts.isCallExpression(inner) && isIdentifierNamed(inner.expression, nextParam)
              && inner.arguments.length === 0 && isAuthorizedZeroArgNext(inner)) {
              tryHasAuthorizedNext = true;
            }
          });
        }
        if (!errName || !isIdentifierNamed(parent.arguments[0], errName) || !tryHasAuthorizedNext) {
          violations.push(`authorization.ts: ${fnLabel} calls ${nextParam}(...) with unexpected argument or outside error-forwarding catch`);
        }
      } else {
        violations.push(`authorization.ts: ${fnLabel} calls ${nextParam}(...) with unexpected argument count`);
      }
    }
  });

  if (authorizedZeroArgNextCount === 0) {
    violations.push(`authorization.ts: ${fnLabel} must invoke ${nextParam}() inside the authorized branch`);
  }
}

function findReturnedExpressMiddleware(fn) {
  let middleware = null;
  for (const stmt of fn.body.statements) {
    if (ts.isReturnStatement(stmt) && stmt.expression) {
      const target = unwrapExpr(stmt.expression);
      if ((ts.isArrowFunction(target) || ts.isFunctionExpression(target)) && target.parameters.length === 3) {
        middleware = target;
      }
    }
  }
  return middleware;
}

function inspectRequireRoleAst(fn, violations) {
  if (!fn || !fn.body) {
    violations.push('authorization.ts: exported requireRole missing');
    return null;
  }
  const rolesParam = fn.parameters.length === 1 ? getSimpleParamName(fn.parameters[0]) : null;
  const middleware = findReturnedExpressMiddleware(fn);
  if (!rolesParam || !middleware || !ts.isBlock(middleware.body)) {
    violations.push('authorization.ts: requireRole must return an Express (req, res, next) middleware');
    return null;
  }
  const reqParam = getSimpleParamName(middleware.parameters[0]);
  const resParam = getSimpleParamName(middleware.parameters[1]);
  const nextParam = getSimpleParamName(middleware.parameters[2]);
  if (!reqParam || !resParam || !nextParam) {
    violations.push('authorization.ts: requireRole middleware parameters must be simple identifiers');
    return null;
  }

  let validAuthIfThen = null;
  let has503Rejection = false;

  walkAst(middleware.body, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      violations.push('authorization.ts: requireRole middleware must not reassign authorization variables');
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)
      || node.expression.name.text !== 'then' || node.arguments.length < 2) {
      return;
    }
    const authCall = unwrapExpr(node.expression.expression);
    if (!ts.isCallExpression(authCall) || !isIdentifierNamed(authCall.expression, 'authorizeFreshRole')
      || authCall.arguments.length !== 3
      || !isIdentifierNamed(authCall.arguments[0], reqParam)
      || !isIdentifierNamed(authCall.arguments[1], resParam)
      || !isIdentifierNamed(authCall.arguments[2], rolesParam)) {
      return;
    }

    const onFulfilled = unwrapExpr(node.arguments[0]);
    const onRejected = unwrapExpr(node.arguments[1]);
    if (onRejected && hasResStatusCall(onRejected, 503, resParam)) {
      has503Rejection = true;
    }
    if ((ts.isArrowFunction(onFulfilled) || ts.isFunctionExpression(onFulfilled)) && onFulfilled.parameters.length === 1) {
      const okParam = getSimpleParamName(onFulfilled.parameters[0]);
      if (okParam) {
        walkAst(onFulfilled.body, (inner) => {
          if (ts.isIfStatement(inner) && isIdentifierNamed(inner.expression, okParam) && !inner.elseStatement) {
            validAuthIfThen = inner.thenStatement;
          }
        });
      }
    }
  });

  if (!validAuthIfThen) {
    violations.push('authorization.ts: requireRole must delegate to authorizeFreshRole(req, res, roles) and gate next() strictly on if (ok)');
  }
  if (!has503Rejection) {
    violations.push('authorization.ts: requireRole must fail closed with 503 on unexpected rejection');
  }

  verifyStrictNextOwnership(
    middleware.body,
    nextParam,
    'requireRole',
    (callNode) => Boolean(validAuthIfThen && isAncestor(validAuthIfThen, callNode)),
    violations,
  );

  return { fn: middleware, reqParam };
}

function inspectRequireStrictAdminClaimAst(fn, violations) {
  if (!fn || !fn.body) {
    violations.push('authorization.ts: exported requireStrictAdminClaim missing');
    return null;
  }
  const middleware = findReturnedExpressMiddleware(fn);
  if (!middleware || !ts.isBlock(middleware.body)) {
    violations.push('authorization.ts: requireStrictAdminClaim must return an Express (req, res, next) middleware');
    return null;
  }
  const reqParam = getSimpleParamName(middleware.parameters[0]);
  const resParam = getSimpleParamName(middleware.parameters[1]);
  const nextParam = getSimpleParamName(middleware.parameters[2]);
  if (!reqParam || !resParam || !nextParam) {
    violations.push('authorization.ts: requireStrictAdminClaim middleware parameters must be simple identifiers');
    return null;
  }

  let validAdminIfThen = null;
  let has403 = false;
  let has503Rejection = false;

  walkAst(middleware.body, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      violations.push('authorization.ts: requireStrictAdminClaim middleware must not reassign authorization variables');
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)
      || node.expression.name.text !== 'then' || node.arguments.length < 2) {
      return;
    }
    const loaderCall = unwrapExpr(node.expression.expression);
    if (!ts.isCallExpression(loaderCall) || !isIdentifierNamed(loaderCall.expression, 'loadFreshCustomClaims')
      || loaderCall.arguments.length !== 1 || !isIdentifierNamed(loaderCall.arguments[0], reqParam)) {
      return;
    }

    const onFulfilled = unwrapExpr(node.arguments[0]);
    const onRejected = unwrapExpr(node.arguments[1]);
    if (onRejected && hasResStatusCall(onRejected, 503, resParam)) {
      has503Rejection = true;
    }
    if ((ts.isArrowFunction(onFulfilled) || ts.isFunctionExpression(onFulfilled))
      && onFulfilled.parameters.length === 1 && ts.isBlock(onFulfilled.body)) {
      const lookupParam = getSimpleParamName(onFulfilled.parameters[0]);
      const stmts = onFulfilled.body.statements;
      if (!lookupParam || stmts.length < 3) return;

      // Statement 0: if (!lookup.ok) { ... return; } (must return early and never call next)
      const s0 = stmts[0];
      const s0Cond = ts.isIfStatement(s0) ? unwrapExpr(s0.expression) : null;
      const s0Body = ts.isIfStatement(s0) ? getStatementsOf(s0.thenStatement) : [];
      const s0EndsReturn = s0Body.length > 0 && ts.isReturnStatement(s0Body[s0Body.length - 1]);
      const s0Ok = Boolean(
        s0Cond && ts.isPrefixUnaryExpression(s0Cond) && s0Cond.operator === ts.SyntaxKind.ExclamationToken
        && isPropertyAccessOn(s0Cond.operand, lookupParam, 'ok')
        && s0EndsReturn && !s0.elseStatement,
      );

      // Statement 1: if (hasOwn(lookup.claims, 'admin') && lookup.claims['admin'] === true) { ... return; }
      const s1 = stmts[1];
      const s1Cond = ts.isIfStatement(s1) ? unwrapExpr(s1.expression) : null;
      let s1CondOk = false;
      if (s1Cond && ts.isBinaryExpression(s1Cond) && s1Cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        const left = unwrapExpr(s1Cond.left);
        const right = unwrapExpr(s1Cond.right);
        const leftOk = ts.isCallExpression(left) && isIdentifierNamed(left.expression, 'hasOwn')
          && left.arguments.length === 2 && isPropertyAccessOn(left.arguments[0], lookupParam, 'claims')
          && getStaticStringValue(left.arguments[1]) === 'admin';
        const rightOk = ts.isBinaryExpression(right) && right.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
          && isBooleanLiteral(right.right, true)
          && (
            (ts.isElementAccessExpression(unwrapExpr(right.left))
              && isPropertyAccessOn(unwrapExpr(right.left).expression, lookupParam, 'claims')
              && getStaticStringValue(unwrapExpr(right.left).argumentExpression) === 'admin')
            || (ts.isPropertyAccessExpression(unwrapExpr(right.left))
              && isPropertyAccessOn(unwrapExpr(right.left).expression, lookupParam, 'claims')
              && unwrapExpr(right.left).name.text === 'admin')
          );
        s1CondOk = leftOk && rightOk;
      }
      const s1Body = ts.isIfStatement(s1) ? getStatementsOf(s1.thenStatement) : [];
      const s1EndsReturn = s1Body.length > 0 && ts.isReturnStatement(s1Body[s1Body.length - 1]);

      if (s0Ok && s1CondOk && s1EndsReturn && !s1.elseStatement) {
        validAdminIfThen = s1.thenStatement;
      }
      if (stmts.slice(2).some((s) => hasResStatusCall(s, 403, resParam))) {
        has403 = true;
      }
    }
  });

  if (!validAdminIfThen) {
    violations.push('authorization.ts: requireStrictAdminClaim must fail-closed on !lookup.ok and guard next() strictly on hasOwn(lookup.claims, "admin") && lookup.claims["admin"] === true');
  }
  if (!has403 || !has503Rejection) {
    violations.push('authorization.ts: requireStrictAdminClaim must fail closed with 403 and 503');
  }

  verifyStrictNextOwnership(
    middleware.body,
    nextParam,
    'requireStrictAdminClaim',
    (callNode) => Boolean(validAdminIfThen && isAncestor(validAdminIfThen, callNode)),
    violations,
  );

  return { fn: middleware, reqParam };
}

function inspectAuthorizationAst(authzSource) {
  const violations = [];
  const { sourceFile, error } = parseTsStrict('src/server/authorization.ts', authzSource);
  if (error || !sourceFile) return [error ?? 'Failed to parse authorization.ts'];

  const currentUserIdFn = findTopLevelFunction(sourceFile, 'currentUserId', { exportedOnly: true });
  inspectCurrentUserIdAst(currentUserIdFn, violations);

  // Check INVALID_CODES covers both USER_NOT_FOUND and USER_DISABLED.
  let hasUserNotFound = false;
  let hasUserDisabled = false;
  walkAst(sourceFile, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text.includes('users/{')) {
        violations.push('authorization.ts: RBAC must not reference users/{ profile paths');
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'collection' && node.arguments.length >= 1) {
      if (getStaticStringValue(node.arguments[0]) === 'users') {
        violations.push("authorization.ts: RBAC must not query collection('users')");
      }
    }
    if (isPropertyAccessOn(node, 'req', 'session')) {
      violations.push('authorization.ts: must never read stale req.session');
    }
    if (ts.isPropertyAccessExpression(node) && isIdentifierNamed(node.expression, 'AuthErrorCode')) {
      if (node.name.text === 'USER_NOT_FOUND') hasUserNotFound = true;
      if (node.name.text === 'USER_DISABLED') hasUserDisabled = true;
    }
  });
  if (!hasUserNotFound || !hasUserDisabled) {
    violations.push('authorization.ts: must explicitly classify AuthErrorCode.USER_NOT_FOUND and AuthErrorCode.USER_DISABLED');
  }

  inspectExtractRolesAst(sourceFile, violations);

  const loadFreshFn = findTopLevelFunction(sourceFile, 'loadFreshCustomClaims', { exportedOnly: true });
  const loadFreshReqParam = inspectLoadFreshCustomClaimsAst(loadFreshFn, violations);

  const authFreshRoleFn = findTopLevelFunction(sourceFile, 'authorizeFreshRole', { exportedOnly: true });
  const authFreshReqParam = inspectAuthorizeFreshRoleAst(authFreshRoleFn, violations);

  const requireRoleFn = findTopLevelFunction(sourceFile, 'requireRole', { exportedOnly: true });
  const requireRoleInfo = inspectRequireRoleAst(requireRoleFn, violations);

  const strictAdminFn = findTopLevelFunction(sourceFile, 'requireStrictAdminClaim', { exportedOnly: true });
  const strictAdminInfo = inspectRequireStrictAdminClaimAst(strictAdminFn, violations);

  const assertSelfFn = findTopLevelFunction(sourceFile, 'assertSelf', { exportedOnly: true });
  const assertSelfReqParam = assertSelfFn && assertSelfFn.parameters.length >= 1
    ? getSimpleParamName(assertSelfFn.parameters[0]) : null;

  // Strict module-wide req confinement: outside currentUserId, every reference to a Request parameter
  // (or identifier named `req`) may ONLY be passed verbatim as arg[0] to currentUserId/loadFreshCustomClaims/authorizeFreshRole.
  const confinedScopes = [
    { scope: loadFreshFn?.body, reqName: loadFreshReqParam, label: 'loadFreshCustomClaims' },
    { scope: authFreshRoleFn?.body, reqName: authFreshReqParam, label: 'authorizeFreshRole' },
    { scope: requireRoleInfo?.fn?.body, reqName: requireRoleInfo?.reqParam, label: 'requireRole' },
    { scope: strictAdminInfo?.fn?.body, reqName: strictAdminInfo?.reqParam, label: 'requireStrictAdminClaim' },
    { scope: assertSelfFn?.body, reqName: assertSelfReqParam, label: 'assertSelf' },
  ];

  for (const { scope, reqName, label } of confinedScopes) {
    if (!scope || !reqName) continue;
    walkAst(scope, (node) => {
      if (isIdentifierValueRef(node) && node.text === reqName && !isDirectAllowedReqForwarding(node)) {
        violations.push(
          `authorization.ts: ${label} must not alias, destructure, or access properties on "${reqName}" (only verbatim forwarding to currentUserId/loadFreshCustomClaims/authorizeFreshRole is allowed)`,
        );
      }
    });
  }

  // Catch any stray `req` reference outside currentUserId anywhere else in the module.
  walkAst(sourceFile, (node) => {
    if (!isIdentifierValueRef(node) || node.text !== 'req') return;
    if (currentUserIdFn && isAncestor(currentUserIdFn, node)) return;
    if (!isDirectAllowedReqForwarding(node)) {
      violations.push('authorization.ts: req may not be aliased, destructured, or property-accessed outside currentUserId(req)');
    }
  });

  return violations;
}

function stmtEndsWithReturn(stmt) {
  const stmts = getStatementsOf(stmt);
  if (stmts.length === 0) return false;
  return ts.isReturnStatement(stmts[stmts.length - 1]);
}

function inspectRequireAuthAst(requireAuthSource) {
  const violations = [];
  const { sourceFile, error } = parseTsStrict('src/server/middleware/requireAuth.ts', requireAuthSource);
  if (error || !sourceFile) return [error ?? 'Failed to parse requireAuth.ts'];

  const fn = findTopLevelFunction(sourceFile, 'requireAuth', { exportedOnly: true });
  if (!fn || !fn.body || !hasAsyncModifier(fn)) {
    violations.push('requireAuth.ts: exported async requireAuth middleware missing');
    return violations;
  }
  if (fn.parameters.length !== 3) {
    violations.push('requireAuth.ts: requireAuth must accept (req, res, next)');
    return violations;
  }
  const reqParam = getSimpleParamName(fn.parameters[0]);
  const resParam = getSimpleParamName(fn.parameters[1]);
  const nextParam = getSimpleParamName(fn.parameters[2]);
  if (!reqParam || !resParam || !nextParam) {
    violations.push('requireAuth.ts: requireAuth parameters must be simple identifiers');
    return violations;
  }

  let hasRevokedCode = false;
  let hasDisabledCode = false;
  walkAst(sourceFile, (node) => {
    if (ts.isPropertyAccessExpression(node) && isIdentifierNamed(node.expression, 'AuthErrorCode')) {
      if (node.name.text === 'ID_TOKEN_REVOKED') hasRevokedCode = true;
      if (node.name.text === 'USER_DISABLED') hasDisabledCode = true;
    }
  });
  if (!hasRevokedCode || !hasDisabledCode) {
    violations.push('requireAuth.ts: must classify AuthErrorCode.ID_TOKEN_REVOKED and AuthErrorCode.USER_DISABLED');
  }

  // Reject any verifyIdToken call anywhere without checkRevoked=true, and reject indirect `arguments`/eval.
  let hasVerifyWithoutRevocationTrue = false;
  walkAst(fn.body, (node) => {
    if (isIdentifierValueRef(node) && (node.text === 'arguments' || node.text === 'eval' || node.text === 'Function')) {
      violations.push(`requireAuth.ts: indirect continuation via "${node.text}" is forbidden`);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'verifyIdToken') {
      if (!(node.arguments.length >= 2 && isBooleanLiteral(node.arguments[1], true))) {
        hasVerifyWithoutRevocationTrue = true;
      }
    }
  });
  if (hasVerifyWithoutRevocationTrue) {
    violations.push('requireAuth.ts: verifyIdToken must be called with checkRevoked=true');
  }

  const stmts = fn.body.statements;
  if (stmts.length < 10) {
    violations.push('requireAuth.ts: requireAuth must follow the full Bearer -> verifyIdToken(token, true) -> uid -> deletion-hold -> session -> req.user/req.session -> return next() sequence');
    return violations;
  }

  // 1. Strict `next` ownership: NO aliasing, NO early next(), NO catch/failure next(); ONLY single final `return next();`.
  const finalStmt = stmts[stmts.length - 1];
  const finalIsReturnNext = Boolean(
    ts.isReturnStatement(finalStmt) && finalStmt.expression
    && ts.isCallExpression(unwrapExpr(finalStmt.expression))
    && isIdentifierNamed(unwrapExpr(finalStmt.expression).expression, nextParam)
    && unwrapExpr(finalStmt.expression).arguments.length === 0,
  );
  if (!finalIsReturnNext) {
    violations.push('requireAuth.ts: final top-level statement must be strictly "return next();"');
  }

  let nextCallCount = 0;
  walkAst(fn.body, (node) => {
    if (!isIdentifierValueRef(node) || node.text !== nextParam) return;
    const parent = node.parent;
    const isDirectZeroArgCall = Boolean(
      parent && ts.isCallExpression(parent) && parent.expression === node && parent.arguments.length === 0,
    );
    if (!isDirectZeroArgCall) {
      violations.push(`requireAuth.ts: must not alias, reassign, or pass "${nextParam}" with unexpected arguments`);
      return;
    }
    nextCallCount += 1;
    if (!isAncestor(finalStmt, parent)) {
      violations.push('requireAuth.ts: next() must never be called before the final authorized return statement (early or failure-branch bypass)');
    }
  });
  if (nextCallCount !== 1) {
    violations.push('requireAuth.ts: requireAuth must invoke next() exactly once at the final authorized exit');
  }

  // 2. Locate exact top-level active stages (rejecting dead-branch or out-of-order constructs).
  let bearerHeaderIdx = -1;
  let authHeaderVar = null;
  let tokenDeclIdx = -1;
  let tokenVar = null;
  let tokenInitExpr = null;
  let decodedDeclIdx = -1;
  let decodedVar = null;
  let verifyTryIdx = -1;
  let uidDeclIdx = -1;
  let uidVar = null;
  let deletionTryIdx = -1;
  let sessionDeclIdx = -1;
  let sessionVar = null;

  for (let idx = 0; idx < stmts.length; idx += 1) {
    const stmt = stmts[idx];

    const constDecl = getConstVarStatement(stmt);
    if (constDecl) {
      const init = unwrapExpr(constDecl.initializer);
      if (bearerHeaderIdx === -1 && ts.isPropertyAccessExpression(init) && init.name.text === 'authorization'
        && isPropertyAccessOn(init.expression, reqParam, 'headers')) {
        bearerHeaderIdx = idx;
        authHeaderVar = constDecl.name;
      } else if (bearerHeaderIdx !== -1 && tokenDeclIdx === -1 && verifyTryIdx === -1) {
        tokenDeclIdx = idx;
        tokenVar = constDecl.name;
        tokenInitExpr = constDecl.initializer;
      } else if (verifyTryIdx !== -1 && uidDeclIdx === -1 && decodedVar) {
        let readsDecodedUid = false;
        walkAst(init, (n) => {
          if (isPropertyAccessOn(n, decodedVar, 'uid')) readsDecodedUid = true;
        });
        if (readsDecodedUid) {
          uidDeclIdx = idx;
          uidVar = constDecl.name;
        }
      } else if (deletionTryIdx !== -1 && sessionDeclIdx === -1 && decodedVar
        && ts.isCallExpression(init) && isIdentifierNamed(init.expression, 'validateServerAuthSession')
        && init.arguments.length === 1 && isIdentifierNamed(init.arguments[0], decodedVar)) {
        sessionDeclIdx = idx;
        sessionVar = constDecl.name;
      }
      continue;
    }

    if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Const) === 0
      && stmt.declarationList.declarations.length === 1) {
      const decl = stmt.declarationList.declarations[0];
      if (ts.isIdentifier(decl.name) && !decl.initializer && decodedDeclIdx === -1 && verifyTryIdx === -1) {
        decodedDeclIdx = idx;
        decodedVar = decl.name.text;
      }
      continue;
    }

    if (ts.isTryStatement(stmt) && stmt.catchClause) {
      if (verifyTryIdx === -1 && decodedVar && tokenVar) {
        verifyTryIdx = idx;
      } else if (verifyTryIdx !== -1 && deletionTryIdx === -1) {
        deletionTryIdx = idx;
      }
    }
  }

  if (bearerHeaderIdx < 0 || tokenDeclIdx <= bearerHeaderIdx || verifyTryIdx <= tokenDeclIdx || decodedDeclIdx < 0 || decodedDeclIdx >= verifyTryIdx) {
    violations.push('requireAuth.ts: Bearer header and token parsing must execute before the active verifyIdToken(idToken, true) try/catch');
    return violations;
  }

  // 2b. Verify Bearer-token provenance: idToken must derive directly from the validated Authorization header variable.
  if (!authHeaderVar || !tokenInitExpr || !isBearerTokenDerivation(tokenInitExpr, authHeaderVar)) {
    violations.push('requireAuth.ts: idToken must derive directly from the validated Authorization header Bearer extraction (hardcoded literals or alternate request sources are forbidden)');
  }

  // 3. Verify the active verifyIdToken try/catch: direct top-level assignment (NO dead branch!), fail-closed catch.
  const verifyTry = stmts[verifyTryIdx];
  let directActiveVerifyCount = 0;
  const authInstanceVars = new Set();
  const adminAppVars = new Set();

  for (const tStmt of verifyTry.tryBlock.statements) {
    const cDecl = getConstVarStatement(tStmt);
    if (cDecl) {
      const cInit = unwrapExpr(cDecl.initializer);
      if (ts.isCallExpression(cInit) && isIdentifierNamed(cInit.expression, 'getServerFirebaseApp') && cInit.arguments.length === 0) {
        adminAppVars.add(cDecl.name);
      } else if (ts.isCallExpression(cInit) && isIdentifierNamed(cInit.expression, 'getAuth') && cInit.arguments.length === 1) {
        const arg0 = unwrapExpr(cInit.arguments[0]);
        if ((ts.isIdentifier(arg0) && adminAppVars.has(arg0.text))
          || (ts.isCallExpression(arg0) && isIdentifierNamed(arg0.expression, 'getServerFirebaseApp'))) {
          authInstanceVars.add(cDecl.name);
        }
      }
      continue;
    }

    if (ts.isExpressionStatement(tStmt)) {
      const expr = unwrapExpr(tStmt.expression);
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && isIdentifierNamed(expr.left, decodedVar)) {
        const rhs = unwrapExpr(expr.right);
        if (ts.isAwaitExpression(rhs)) {
          const call = unwrapExpr(rhs.expression);
          if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)
            && call.expression.name.text === 'verifyIdToken'
            && call.arguments.length === 2
            && isIdentifierNamed(call.arguments[0], tokenVar)
            && isBooleanLiteral(call.arguments[1], true)) {
            const receiver = unwrapExpr(call.expression.expression);
            const validReceiver = (ts.isIdentifier(receiver) && authInstanceVars.has(receiver.text))
              || (ts.isCallExpression(receiver) && isIdentifierNamed(receiver.expression, 'getAuth'));
            if (validReceiver) {
              directActiveVerifyCount += 1;
            }
          }
        }
      }
    }
  }

  if (directActiveVerifyCount !== 1) {
    violations.push('requireAuth.ts: verifyIdToken(idToken, true) must execute unconditionally as a direct top-level try statement bound to decodedToken (no dead-branch verification)');
  }

  // Ensure decodedVar is NEVER assigned anywhere else (blocks overwriting decodedToken with a spoofed object).
  let totalDecodedAssignments = 0;
  walkAst(fn.body, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && isIdentifierNamed(node.left, decodedVar)) {
      totalDecodedAssignments += 1;
    }
  });
  if (totalDecodedAssignments !== 1) {
    violations.push(`requireAuth.ts: "${decodedVar}" must be assigned exclusively by the active verifyIdToken(idToken, true) call`);
  }

  // Verify verifyTry catch block is strictly fail-closed (401 + 503 with logSafeFailure, unconditional return).
  const vCatch = verifyTry.catchClause.block;
  const vCatchLast = vCatch.statements[vCatch.statements.length - 1];
  const vCatch401 = hasResStatusCall(vCatch, 401, resParam);
  const vCatch503 = hasResStatusCall(vCatch, 503, resParam);
  let vCatchLogs = false;
  walkAst(vCatch, (n) => {
    if (ts.isCallExpression(n) && isIdentifierNamed(n.expression, 'logSafeFailure')) vCatchLogs = true;
  });
  if (!vCatch401 || !vCatch503 || !vCatchLogs || !ts.isReturnStatement(vCatchLast)) {
    violations.push('requireAuth.ts: verifyIdToken catch block must fail closed with 401/503, logSafeFailure, and unconditional return');
  }

  // 4. Verify downstream uid, deletion-hold, and session checks exist in exact order after verifyTryIdx.
  if (uidDeclIdx <= verifyTryIdx || deletionTryIdx <= uidDeclIdx || sessionDeclIdx <= deletionTryIdx) {
    violations.push('requireAuth.ts: uid check, account_deletions hold check, and validateServerAuthSession(decodedToken) must execute sequentially after verifyIdToken');
    return violations;
  }

  // Verify deletionTry queries account_deletions.doc(uid) and its catch fails closed with 503 + unconditional return.
  let deletionQueriesAccountDeletions = false;
  let deletionUsesUidDoc = false;
  walkAst(stmts[deletionTryIdx].tryBlock, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      if (n.expression.name.text === 'collection' && n.arguments.length >= 1
        && getStaticStringValue(n.arguments[0]) === 'account_deletions') {
        deletionQueriesAccountDeletions = true;
      }
      if (n.expression.name.text === 'doc' && n.arguments.length >= 1
        && uidVar && isIdentifierNamed(n.arguments[0], uidVar)) {
        deletionUsesUidDoc = true;
      }
    }
  });
  if (!deletionQueriesAccountDeletions || !deletionUsesUidDoc) {
    violations.push('requireAuth.ts: account_deletions check must query collection("account_deletions").doc(uid)');
  }
  const dCatch = stmts[deletionTryIdx].catchClause.block;
  const dCatchLast = dCatch.statements[dCatch.statements.length - 1];
  if (!hasResStatusCall(dCatch, 503, resParam) || !ts.isReturnStatement(dCatchLast)) {
    violations.push('requireAuth.ts: account_deletions catch block must fail closed with 503 and unconditional return');
  }

  // Verify every top-level `if` guard between bearer parsing and req.user assignment returns early (cannot fall through),
  // and verify required 401/409 guards are present and connected to the actual authHeader / idToken variables.
  let hasPreVerify401Guards = 0;
  let hasBearerHeaderGuard = false;
  let hasTokenFormatGuard = false;
  let hasUid401Guard = false;
  let has409Guard = false;
  let hasSession401Guard = false;
  for (let idx = bearerHeaderIdx; idx < stmts.length - 1; idx += 1) {
    const stmt = stmts[idx];
    if (ts.isIfStatement(stmt)) {
      if (!stmtEndsWithReturn(stmt.thenStatement) || stmt.elseStatement) {
        violations.push('requireAuth.ts: every top-level authentication guard if-statement must return early on failure');
      }
      if (idx < verifyTryIdx && hasResStatusCall(stmt.thenStatement, 401, resParam)) {
        hasPreVerify401Guards += 1;
        const condExpr = unwrapExpr(stmt.expression);
        const isDeadGuard = isBooleanLiteral(condExpr, true) || hasShortCircuitFalseAnd(condExpr);
        if (idx > bearerHeaderIdx && idx < tokenDeclIdx && !isDeadGuard
          && authHeaderVar && conditionReferencesIdentifier(condExpr, authHeaderVar)) {
          let hasBearerCheck = false;
          walkAst(condExpr, (n) => {
            if (ts.isRegularExpressionLiteral(n) && /Bearer/i.test(n.text)) hasBearerCheck = true;
            if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
              && n.expression.name.text === 'startsWith' && n.arguments.length >= 1
              && getStaticStringValue(n.arguments[0]) === 'Bearer ') {
              hasBearerCheck = true;
            }
          });
          if (hasBearerCheck) hasBearerHeaderGuard = true;
        }
        if (idx > tokenDeclIdx && idx < verifyTryIdx && !isDeadGuard
          && tokenVar && conditionReferencesIdentifier(condExpr, tokenVar)) {
          hasTokenFormatGuard = true;
        }
      }
      if (idx > uidDeclIdx && idx < deletionTryIdx && hasResStatusCall(stmt.thenStatement, 401, resParam)) {
        hasUid401Guard = true;
      }
      if (idx > deletionTryIdx && idx < sessionDeclIdx && hasResStatusCall(stmt.thenStatement, 409, resParam)) {
        has409Guard = true;
      }
      if (idx > sessionDeclIdx && hasResStatusCall(stmt.thenStatement, 401, resParam)) {
        hasSession401Guard = true;
      }
    }
  }
  if (hasPreVerify401Guards < 2) {
    violations.push('requireAuth.ts: Bearer header and JWT format guards must return 401 before verifyIdToken');
  }
  if (!hasBearerHeaderGuard) {
    violations.push('requireAuth.ts: Bearer header 401 guard must validate the extracted Authorization header variable (constant or unrelated guard conditions are forbidden)');
  }
  if (!hasTokenFormatGuard) {
    violations.push('requireAuth.ts: JWT format 401 guard must validate the extracted idToken variable before verifyIdToken');
  }
  if (!hasUid401Guard) {
    violations.push('requireAuth.ts: empty decodedToken.uid guard must return 401');
  }
  if (!has409Guard) {
    violations.push('requireAuth.ts: account_deletions hold must block with HTTP 409 before proceeding');
  }
  if (!hasSession401Guard) {
    violations.push('requireAuth.ts: invalid validateServerAuthSession result must return 401 before next()');
  }

  // 5. Verify req.user and req.session are assigned ONLY after sessionDeclIdx, strictly to decodedVar / sessionVar,
  // prevent shadowing/re-declaring critical auth variables inside nested blocks/try (S2-1),
  // and enforce complete identity integrity (no Object.assign, defineProperty, Reflect.*, cast/compound/session mutations, or aliasing).
  const criticalAuthVars = new Set([authHeaderVar, tokenVar, decodedVar, uidVar, sessionVar].filter(Boolean));
  const criticalDeclCounts = new Map();
  walkAst(fn.body, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && criticalAuthVars.has(node.name.text)) {
      criticalDeclCounts.set(node.name.text, (criticalDeclCounts.get(node.name.text) ?? 0) + 1);
    }
    if ((ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node))
      && node.name && ts.isIdentifier(node.name) && criticalAuthVars.has(node.name.text)) {
      violations.push(`requireAuth.ts: shadowing critical auth variable "${node.name.text}" is forbidden`);
    }
  });
  for (const varName of criticalAuthVars) {
    if ((criticalDeclCounts.get(varName) ?? 0) !== 1) {
      violations.push(`requireAuth.ts: critical auth variable "${varName}" must be declared exactly once without shadowing`);
    }
  }

  const protectedIdentityRoots = new Set([reqParam, decodedVar, sessionVar].filter(Boolean));
  let userAssignCount = 0;
  let sessionAssignCount = 0;
  walkAst(fn.body, (node) => {
    const mutatorAccess = findObjectOrReflectMutatorAccess(node);
    if (mutatorAccess) {
      violations.push(`requireAuth.ts: mutator "${mutatorAccess}" is forbidden inside requireAuth`);
    }
    if (ts.isDeleteExpression(node)) {
      violations.push('requireAuth.ts: delete expressions are forbidden inside requireAuth');
    }
    if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      violations.push('requireAuth.ts: destructuring request or identity state is unsupported (fail-closed)');
    }
    if (isUpdateUnaryOp(node)) {
      const rootName = getRootIdentifierOfAccessChain(node.operand);
      if (rootName && protectedIdentityRoots.has(rootName)) {
        violations.push(`requireAuth.ts: increment/decrement mutation on protected identity "${rootName}" is forbidden`);
      }
    }
    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const leftRoot = getRootIdentifierOfAccessChain(node.left);
      if (leftRoot && protectedIdentityRoots.has(leftRoot)) {
        const isPlainEquals = node.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        const isAllowedDecodedAssign = isPlainEquals && decodedVar && isIdentifierNamed(node.left, decodedVar);
        const isAllowedReqUserAssign = isPlainEquals && isPropertyAccessOn(node.left, reqParam, 'user');
        const isAllowedReqSessionAssign = isPlainEquals && isPropertyAccessOn(node.left, reqParam, 'session');
        if (!isAllowedDecodedAssign && !isAllowedReqUserAssign && !isAllowedReqSessionAssign) {
          violations.push(`requireAuth.ts: compound or property assignment on protected identity "${leftRoot}" is forbidden`);
        }
      }
    }
    if (isIdentifierValueRef(node) && node.text === reqParam) {
      const { wrapped, parent } = getEffectiveParent(node);
      const isHeadersRead = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped
        && isPropertyAccessOn(parent, reqParam, 'headers'),
      );
      const isUserAccess = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped
        && isPropertyAccessOn(parent, reqParam, 'user'),
      );
      const isSessionAccess = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped
        && isPropertyAccessOn(parent, reqParam, 'session'),
      );
      if (isUserAccess) {
        const { wrapped: userWrapped, parent: userParent } = getEffectiveParent(parent);
        const isExactDirectAssignLhs = Boolean(
          userParent && ts.isBinaryExpression(userParent)
          && userParent.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && userParent.left === userWrapped,
        );
        if (!isExactDirectAssignLhs) {
          violations.push('requireAuth.ts: req.user must not be mutated, aliased, or passed to external/aliased calls');
        }
      } else if (isSessionAccess) {
        const { wrapped: sessWrapped, parent: sessParent } = getEffectiveParent(parent);
        const isExactDirectAssignLhs = Boolean(
          sessParent && ts.isBinaryExpression(sessParent)
          && sessParent.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && sessParent.left === sessWrapped,
        );
        if (!isExactDirectAssignLhs) {
          violations.push('requireAuth.ts: req.session must not be mutated, aliased, or passed to external/aliased calls');
        }
      } else if (!isHeadersRead) {
        violations.push(`requireAuth.ts: unsupported reference or alias on "${reqParam}" (only req.headers, req.user=, and req.session= are permitted)`);
      }
    }
    if (decodedVar && isIdentifierValueRef(node) && node.text === decodedVar) {
      const { wrapped, parent } = getEffectiveParent(node);
      const isAssignTarget = Boolean(
        parent && ts.isBinaryExpression(parent)
        && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && parent.left === wrapped,
      );
      const isReqUserAssignRhs = Boolean(
        parent && ts.isBinaryExpression(parent)
        && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && parent.right === wrapped
        && isPropertyAccessOn(parent.left, reqParam, 'user'),
      );
      const isUidPropRead = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped
        && isPropertyAccessOn(parent, decodedVar, 'uid'),
      );
      const isValidateSessionArg = Boolean(
        parent && ts.isCallExpression(parent)
        && isIdentifierNamed(parent.expression, 'validateServerAuthSession')
        && parent.arguments.length === 1
        && parent.arguments[0] === wrapped,
      );
      if (isUidPropRead) {
        const { wrapped: uidPropWrapped, parent: uidPropParent } = getEffectiveParent(parent);
        if (uidPropParent && ts.isBinaryExpression(uidPropParent)
          && isAssignmentOperator(uidPropParent.operatorToken.kind)
          && uidPropParent.left === uidPropWrapped) {
          violations.push(`requireAuth.ts: must not mutate "${decodedVar}.uid"`);
        }
      } else if (!isAssignTarget && !isReqUserAssignRhs && !isValidateSessionArg) {
        violations.push(`requireAuth.ts: "${decodedVar}" must not be mutated, aliased, or passed to arbitrary calls`);
      }
    }
    if (sessionVar && isIdentifierValueRef(node) && node.text === sessionVar) {
      const { wrapped, parent } = getEffectiveParent(node);
      const isReqSessionAssignRhs = Boolean(
        parent && ts.isBinaryExpression(parent)
        && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && parent.right === wrapped
        && isPropertyAccessOn(parent.left, reqParam, 'session'),
      );
      const isSessionPropRead = Boolean(
        parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
        && parent.expression === wrapped
        && (isPropertyAccessOn(parent, sessionVar, 'isAuthenticated') || isPropertyAccessOn(parent, sessionVar, 'user')),
      );
      if (isSessionPropRead) {
        const { wrapped: sPropWrapped, parent: sPropParent } = getEffectiveParent(parent);
        if (isPropertyAccessOn(parent, sessionVar, 'user')) {
          const isUserUidRead = Boolean(
            sPropParent && (ts.isPropertyAccessExpression(sPropParent) || ts.isElementAccessExpression(sPropParent))
            && sPropParent.expression === sPropWrapped
            && (
              (ts.isPropertyAccessExpression(sPropParent) && sPropParent.name.text === 'uid')
              || (ts.isElementAccessExpression(sPropParent) && getStaticStringValue(sPropParent.argumentExpression) === 'uid')
            ),
          );
          if (!isUserUidRead) {
            violations.push(`requireAuth.ts: "${sessionVar}.user" may only be read via "${sessionVar}.user?.uid"`);
          }
        }
      } else if (!isReqSessionAssignRhs) {
        violations.push(`requireAuth.ts: "${sessionVar}" must not be mutated, aliased, or passed to arbitrary calls`);
      }
    }
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
    if (isPropertyAccessOn(node.left, reqParam, 'user')) {
      userAssignCount += 1;
      const topStmtIdx = stmts.findIndex((s) => isAncestor(s, node));
      if (topStmtIdx <= sessionDeclIdx || topStmtIdx >= stmts.length - 1 || !isIdentifierNamed(node.right, decodedVar)) {
        violations.push('requireAuth.ts: req.user may only be assigned to the verified decodedToken after all auth and session guards pass');
      }
    }
    if (isPropertyAccessOn(node.left, reqParam, 'session')) {
      sessionAssignCount += 1;
      const topStmtIdx = stmts.findIndex((s) => isAncestor(s, node));
      if (topStmtIdx <= sessionDeclIdx || topStmtIdx >= stmts.length - 1 || !isIdentifierNamed(node.right, sessionVar)) {
        violations.push('requireAuth.ts: req.session may only be assigned to the validated session after all auth and session guards pass');
      }
    }
  });
  if (userAssignCount !== 1 || sessionAssignCount !== 1) {
    violations.push('requireAuth.ts: requireAuth must assign req.user = decodedToken and req.session = session exactly once after verification');
  }

  return violations;
}

function inspectAuditLogsRouteAst(auditLogsSource) {
  const violations = [];
  const { sourceFile, error } = parseTsStrict('src/server/routes/auditLogs.ts', auditLogsSource);
  if (error || !sourceFile) return [error ?? 'Failed to parse auditLogs.ts'];

  // Module-wide read-only contract across the ENTIRE auditLogs.ts file:
  // reject direct, aliased, destructured, stored, or computed Firestore mutation access.
  walkAst(sourceFile, (node) => {
    if (ts.isPropertyAccessExpression(node) && MUTATING_FIRESTORE_METHODS.has(node.name.text)) {
      violations.push(`auditLogs.ts: forbidden Firestore mutator property ".${node.name.text}" in read-only audit-log module`);
    }
    if (ts.isElementAccessExpression(node)) {
      const staticKey = getStaticStringValue(node.argumentExpression);
      if (staticKey !== null && MUTATING_FIRESTORE_METHODS.has(staticKey)) {
        violations.push(`auditLogs.ts: forbidden computed Firestore mutator access ["${staticKey}"] in read-only audit-log module`);
      } else if (!ts.isNumericLiteral(unwrapExpr(node.argumentExpression))) {
        violations.push('auditLogs.ts: dynamic or computed bracket access is forbidden in read-only audit-log module (fail-closed)');
      }
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const keyName = node.propertyName
        ? (ts.isIdentifier(node.propertyName) || ts.isStringLiteral(node.propertyName) ? node.propertyName.text : null)
        : (ts.isIdentifier(node.name) ? node.name.text : null);
      if (keyName && MUTATING_FIRESTORE_METHODS.has(keyName)) {
        violations.push(`auditLogs.ts: forbidden destructured Firestore mutator "${keyName}" in read-only audit-log module`);
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const targetObj = unwrapExpr(node.expression.expression);
      const method = node.expression.name.text;
      if ((isIdentifierNamed(targetObj, 'Reflect') && method === 'get')
        || (isIdentifierNamed(targetObj, 'Object') && method === 'getOwnPropertyDescriptor')) {
        violations.push(`auditLogs.ts: reflective property access (${targetObj.text}.${method}) is forbidden in read-only audit-log module`);
      }
    }
  });

  const fn = findTopLevelFunction(sourceFile, 'createAuditLogRouter', { exportedOnly: true });
  if (!fn || !fn.body) {
    violations.push('auditLogs.ts: exported createAuditLogRouter missing');
    return violations;
  }

  // Locate Router() instances inside createAuditLogRouter and enforce GET-only registration + no router aliasing.
  const routerVars = new Set();
  walkAst(fn.body, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrapExpr(node.initializer);
      if (ts.isCallExpression(init) && isIdentifierNamed(init.expression, 'Router')) {
        routerVars.add(node.name.text);
      }
    }
  });
  if (routerVars.size !== 1) {
    violations.push('auditLogs.ts: createAuditLogRouter must instantiate exactly one Express Router()');
  }

  let hasAuditLogsGet = false;
  let queriesAuditLogsCollection = false;

  walkAst(fn.body, (node) => {
    if (isIdentifierValueRef(node) && routerVars.has(node.text)) {
      const parent = node.parent;
      const isReturnRouter = ts.isReturnStatement(parent) && unwrapExpr(parent.expression) === node;
      const isRouterProp = ts.isPropertyAccessExpression(parent) && unwrapExpr(parent.expression) === node;
      if (!isReturnRouter && !isRouterProp) {
        violations.push(`auditLogs.ts: router variable "${node.text}" must not be aliased or passed outside direct GET route registration`);
      } else if (isRouterProp) {
        const method = parent.name.text;
        if (method !== 'get') {
          violations.push(`auditLogs.ts: non-GET route registration "router.${method}(...)" is forbidden in read-only audit-log router`);
        } else if (ts.isCallExpression(parent.parent) && parent.parent.expression === parent
          && parent.parent.arguments.length >= 2 && getStaticStringValue(parent.parent.arguments[0]) === '/audit-logs') {
          hasAuditLogsGet = true;
        }
      }
    }

    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'collection' && node.arguments.length >= 1
      && getStaticStringValue(node.arguments[0]) === 'audit_logs') {
      queriesAuditLogsCollection = true;
    }
  });

  if (!hasAuditLogsGet || !queriesAuditLogsCollection) {
    violations.push("auditLogs.ts: createAuditLogRouter must expose GET '/audit-logs' reading Admin SDK collection('audit_logs')");
  }

  return violations;
}

function isValidGuardedAuditMount(callExpr, auditFactoryNames) {
  if (!ts.isCallExpression(callExpr) || !ts.isPropertyAccessExpression(callExpr.expression)) {
    return { valid: false, reason: 'createAuditLogRouter must be mounted directly inside app.use(...)' };
  }
  if (!isIdentifierNamed(callExpr.expression.expression, 'app') || callExpr.expression.name.text !== 'use') {
    return { valid: false, reason: 'createAuditLogRouter must be mounted via app.use("/api/admin", requireAuth, requireRole(...), createAuditLogRouter(...))' };
  }

  const args = callExpr.arguments;
  const routerArgIndex = args.findIndex((arg) => {
    const target = unwrapExpr(arg);
    return ts.isCallExpression(target) && ts.isIdentifier(unwrapExpr(target.expression))
      && auditFactoryNames.has(unwrapExpr(target.expression).text);
  });

  if (routerArgIndex < 3) {
    return { valid: false, reason: 'createAuditLogRouter must be mounted via app.use("/api/admin", requireAuth, requireRole(...), createAuditLogRouter(...))' };
  }

  if (getStaticStringValue(args[0]) !== '/api/admin') {
    return { valid: false, reason: 'createAuditLogRouter must be mounted strictly on "/api/admin"' };
  }

  const preMiddleware = args.slice(1, routerArgIndex);
  const authIndex = preMiddleware.findIndex((arg) => isIdentifierNamed(arg, 'requireAuth'));
  const roleIndex = preMiddleware.findIndex((arg) => {
    const target = unwrapExpr(arg);
    return ts.isCallExpression(target) && isIdentifierNamed(target.expression, 'requireRole');
  });

  if (authIndex < 0) {
    return { valid: false, reason: 'createAuditLogRouter mount must include requireAuth before the router' };
  }
  if (roleIndex < 0) {
    return { valid: false, reason: 'createAuditLogRouter mount must include requireRole(...) before the router' };
  }
  if (authIndex > roleIndex) {
    return { valid: false, reason: 'requireAuth must precede requireRole(...) on createAuditLogRouter mount' };
  }

  const roleCall = unwrapExpr(preMiddleware[roleIndex]);
  if (roleCall.arguments.length === 0) {
    return { valid: false, reason: 'requireRole(...) on createAuditLogRouter mount must specify privileged roles' };
  }
  for (const rArg of roleCall.arguments) {
    const roleLit = getStaticStringValue(rArg);
    if (!roleLit || !PRIVILEGED_ROLES.has(roleLit)) {
      return { valid: false, reason: 'requireRole(...) on createAuditLogRouter mount must use only privileged KlarRole literals' };
    }
  }

  return { valid: true, reason: null };
}

function isAllowedOneArgGlobalMiddleware(expr) {
  const target = unwrapExpr(expr);
  if (!target) return false;
  if (ts.isArrowFunction(target) || ts.isFunctionExpression(target)) return true;
  if (ts.isIdentifier(target) && ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_IDENTIFIERS.has(target.text)) return true;
  if (ts.isPropertyAccessExpression(target) && ts.isIdentifier(unwrapExpr(target.expression))
    && ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_OWNERS.has(unwrapExpr(target.expression).text)) {
    return true;
  }
  if (ts.isCallExpression(target)) {
    const callee = unwrapExpr(target.expression);
    if (ts.isIdentifier(callee) && ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_CALLS.has(callee.text)) return true;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(unwrapExpr(callee.expression))
      && ALLOWED_GLOBAL_ONE_ARG_MIDDLEWARE_OWNERS.has(unwrapExpr(callee.expression).text)
      && callee.name.text !== 'Router') {
      return true;
    }
  }
  return false;
}

function inspectServerAuditMountAst(serverSource) {
  const violations = [];
  const { sourceFile, error } = parseTsStrict('server.ts', serverSource);
  if (error || !sourceFile) return [error ?? 'Failed to parse server.ts'];

  // Track createAuditLogRouter, requireAuth, and requireRole imports and reject namespace imports of auditLogs.
  const auditFactoryNames = new Set(['createAuditLogRouter']);
  let hasImportedRequireAuth = false;
  let hasImportedRequireRole = false;
  let hasImportedAuditRouter = false;

  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    const spec = getStaticStringValue(stmt.moduleSpecifier) ?? '';
    const clause = stmt.importClause;

    if (spec.endsWith('/auditLogs') || spec.endsWith('/auditLogs.ts')) {
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        violations.push('server.ts: namespace import of auditLogs module is unsupported (fail-closed)');
      }
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          const importedName = (el.propertyName ?? el.name).text;
          if (importedName === 'createAuditLogRouter') {
            hasImportedAuditRouter = true;
            auditFactoryNames.add(el.name.text);
          }
        }
      }
    }

    if (spec.endsWith('/middleware/requireAuth') || spec.endsWith('/middleware/requireAuth.ts')) {
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if ((el.propertyName ?? el.name).text === 'requireAuth' && el.name.text === 'requireAuth') {
            hasImportedRequireAuth = true;
          }
        }
      }
    }

    if (spec.endsWith('/authorization') || spec.endsWith('/authorization.ts')) {
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if ((el.propertyName ?? el.name).text === 'requireRole' && el.name.text === 'requireRole') {
            hasImportedRequireRole = true;
          }
        }
      }
    }
  }

  if (!hasImportedRequireAuth) {
    violations.push('server.ts: requireAuth must be imported from ./src/server/middleware/requireAuth');
  }
  if (!hasImportedRequireRole) {
    violations.push('server.ts: requireRole must be imported from ./src/server/authorization');
  }
  if (!hasImportedAuditRouter) {
    violations.push('server.ts: createAuditLogRouter must be imported from ./src/server/routes/auditLogs');
  }

  // Reject local shadowing, reassignment, or aliasing of imported requireAuth/requireRole (closes X3c),
  // direct or lexically-scoped statically computed `audit_logs` collection access (closes X3b / F3 / ADV-F3-1),
  // and dynamic imports of auditLogs.
  // Note: arbitrary mutable `let`, env-derived, runtime, or DB-derived collection names remain a documented static limit.
  const localRouterVars = new Set();
  function walkServerScoped(node, scopeConstStrings) {
    const activeScope = isLexicalScopeNode(node) ? new Map(scopeConstStrings) : scopeConstStrings;

    if (ts.isFunctionLike(node) && node.parameters) {
      for (const param of node.parameters) {
        deleteBindingNames(param.name, activeScope);
      }
    }

    if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) {
      deleteBindingNames(node.name, activeScope);
    }

    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      if (node.name.text === 'requireAuth' || node.name.text === 'requireRole') {
        violations.push(`server.ts: local declaration shadowing imported "${node.name.text}" is forbidden`);
      }
      const isConstDecl = Boolean(
        node.parent && ts.isVariableDeclarationList(node.parent)
        && (node.parent.flags & ts.NodeFlags.Const) !== 0,
      );
      if (isConstDecl && node.initializer) {
        const resolvedConst = resolveStaticStringExpr(node.initializer, activeScope);
        if (resolvedConst !== null) {
          activeScope.set(node.name.text, resolvedConst);
          if (resolvedConst === 'audit_logs') {
            violations.push('server.ts: statically computed "audit_logs" collection alias in server.ts is forbidden');
          }
        } else {
          activeScope.delete(node.name.text);
        }
      } else {
        // Non-const binding (let/var) shadows any outer immutable const with the same identifier.
        activeScope.delete(node.name.text);
      }
      if (node.initializer) {
        const init = unwrapExpr(node.initializer);
        if (isIdentifierNamed(init, 'requireAuth') || isIdentifierNamed(init, 'requireRole')) {
          violations.push(`server.ts: aliasing imported "${init.text}" is unsupported (fail-closed)`);
        }
        if (ts.isCallExpression(init)) {
          const callee = unwrapExpr(init.expression);
          const isRouterFactory = isIdentifierNamed(callee, 'Router')
            || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'Router');
          if (isRouterFactory) {
            localRouterVars.add(node.name.text);
          }
        }
      }
    }
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name
      && (node.name.text === 'requireAuth' || node.name.text === 'requireRole')) {
      violations.push(`server.ts: local ${ts.isFunctionDeclaration(node) ? 'function' : 'class'} shadowing imported "${node.name.text}" is forbidden`);
    }
    if (ts.isParameter(node) && ts.isIdentifier(node.name)
      && (node.name.text === 'requireAuth' || node.name.text === 'requireRole')) {
      violations.push(`server.ts: parameter shadowing imported "${node.name.text}" is forbidden`);
    }
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name)
      && (node.name.text === 'requireAuth' || node.name.text === 'requireRole')) {
      violations.push(`server.ts: destructuring binding shadowing imported "${node.name.text}" is forbidden`);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && (isIdentifierNamed(node.left, 'requireAuth') || isIdentifierNamed(node.left, 'requireRole'))) {
      violations.push(`server.ts: reassigning imported "${unwrapExpr(node.left).text}" is forbidden`);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'collection' && node.arguments.length >= 1) {
      const colName = resolveStaticStringExpr(node.arguments[0], activeScope);
      if (colName === 'audit_logs' || (colName === null && node.arguments[0].getText(sourceFile).includes('audit_logs'))) {
        violations.push('server.ts: direct Firestore collection("audit_logs") access in server.ts is forbidden; reads must flow exclusively through createAuditLogRouter');
      }
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === 'audit_logs') {
      violations.push('server.ts: direct "audit_logs" collection reference in server.ts is forbidden');
    }
    if ((ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) || ts.isTemplateExpression(node)) {
      const resolvedExpr = resolveStaticStringExpr(node, activeScope);
      if (resolvedExpr === 'audit_logs') {
        violations.push('server.ts: statically computed "audit_logs" collection expression in server.ts is forbidden');
      }
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || isIdentifierNamed(node.expression, 'require'))
      && node.arguments.length >= 1) {
      const modStr = getStaticStringValue(node.arguments[0]) ?? '';
      if (modStr.includes('auditLogs')) {
        violations.push('server.ts: dynamic import/require of auditLogs module is unsupported (fail-closed)');
      }
    }

    ts.forEachChild(node, (child) => walkServerScoped(child, activeScope));
  }
  walkServerScoped(sourceFile, new Map());

  // Verify OEFFENTLICH does not exempt /api/admin or /api/admin/audit-logs.
  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'OEFFENTLICH' && node.initializer) {
      walkAst(node.initializer, (inner) => {
        const lit = getStaticStringValue(inner);
        if (lit && (lit === '/api/admin' || AUDIT_LOG_ROUTE_PATTERN.test(lit))) {
          violations.push(`server.ts: OEFFENTLICH must never exempt "${lit}"`);
        }
      });
    }
  });

  // Reject aliasing of `app` (e.g. `const serverApp = app;`) or computed `app[method](...)`.
  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && isIdentifierNamed(node.initializer, 'app')) {
      violations.push('server.ts: aliasing Express "app" instance is unsupported (fail-closed)');
    }
    if (ts.isElementAccessExpression(node) && isIdentifierNamed(node.expression, 'app')) {
      violations.push('server.ts: computed bracket access on Express "app[...]" is unsupported (fail-closed)');
    }
  });

  // Inspect EVERY non-import identifier reference to createAuditLogRouter (and any import alias).
  const validatedMountCalls = new Set();
  walkAst(sourceFile, (node) => {
    if (!isIdentifierValueRef(node) || !auditFactoryNames.has(node.text)) return;

    const callParent = node.parent;
    if (!callParent || !ts.isCallExpression(callParent) || unwrapExpr(callParent.expression) !== node) {
      violations.push(`server.ts: "${node.text}" must not be aliased or referenced outside its guarded app.use mount`);
      return;
    }

    let mountParent = callParent.parent;
    while (mountParent && (ts.isParenthesizedExpression(mountParent) || ts.isAsExpression(mountParent))) {
      mountParent = mountParent.parent;
    }
    if (!mountParent || !ts.isCallExpression(mountParent) || !mountParent.arguments.some((a) => unwrapExpr(a) === callParent)) {
      violations.push(`server.ts: ${node.text}(...) result must not be stored in a variable or mounted indirectly`);
      return;
    }

    const check = isValidGuardedAuditMount(mountParent, auditFactoryNames);
    if (!check.valid) {
      violations.push(`server.ts: ${check.reason}`);
    } else {
      validatedMountCalls.add(mountParent);
    }
  });

  if (validatedMountCalls.size === 0) {
    violations.push('server.ts: guarded app.use("/api/admin", requireAuth, requireRole(...), createAuditLogRouter(...)) mount missing');
  } else if (validatedMountCalls.size > 1) {
    violations.push('server.ts: duplicate createAuditLogRouter mounts detected (expected exactly 1 guarded mount)');
  }

  // Inspect ALL app.<method>(...) calls AND locally created Router() instances (closes X3a).
  walkAst(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const args = node.arguments;
    if (args.length === 0) return;

    const receiver = unwrapExpr(node.expression.expression);
    const isAppCall = isIdentifierNamed(receiver, 'app');
    const isLocalRouterCall = ts.isIdentifier(receiver) && localRouterVars.has(receiver.text);

    if (isLocalRouterCall && (EXPRESS_HTTP_METHODS.has(method) || method === 'use')) {
      const staticPath = getStaticStringValue(args[0]);
      if (EXPRESS_HTTP_METHODS.has(method) && staticPath === null) {
        violations.push(`server.ts: computed or aliased route path on local sub-router "${receiver.text}.${method}(...)" is unsupported (fail-closed)`);
        return;
      }
      if (method === 'use' && args.length >= 2 && staticPath === null) {
        violations.push(`server.ts: computed or aliased mount path on local sub-router "${receiver.text}.use(...)" is unsupported (fail-closed)`);
        return;
      }
      if (staticPath !== null && AUDIT_LOG_ROUTE_PATTERN.test(staticPath)) {
        violations.push(`server.ts: direct/alternative registration of audit-logs route "${staticPath}" on local sub-router is forbidden`);
      }
      return;
    }

    // Reject any direct audit-logs registration even on another router object inside server.ts.
    if (!isAppCall && (EXPRESS_HTTP_METHODS.has(method) || method === 'use')) {
      const staticPath = getStaticStringValue(args[0]);
      if (staticPath !== null && AUDIT_LOG_ROUTE_PATTERN.test(staticPath)) {
        violations.push(`server.ts: direct/alternative registration of audit-logs route "${staticPath}" is forbidden`);
      }
      return;
    }

    if (!isAppCall) return;

    if (EXPRESS_HTTP_METHODS.has(method)) {
      const staticPath = getStaticStringValue(args[0]);
      if (staticPath === null) {
        violations.push(`server.ts: computed or aliased route path in app.${method}(...) is unsupported (fail-closed)`);
        return;
      }
      if (AUDIT_LOG_ROUTE_PATTERN.test(staticPath)) {
        violations.push(`server.ts: direct/alternative registration of audit-logs route "${staticPath}" is forbidden`);
      }
      return;
    }

    if (method === 'use') {
      const staticPath = getStaticStringValue(args[0]);
      if (args.length === 1) {
        if (!isAllowedOneArgGlobalMiddleware(args[0])) {
          violations.push('server.ts: unclassified 1-argument app.use(...) mount is unsupported (fail-closed)');
        }
        return;
      }
      if (args.length >= 2 && staticPath === null) {
        violations.push('server.ts: computed or aliased mount path in app.use(...) is unsupported (fail-closed)');
        return;
      }
      if (staticPath !== null && AUDIT_LOG_ROUTE_PATTERN.test(staticPath)) {
        violations.push(`server.ts: direct/alternative app.use mount on audit-logs path "${staticPath}" is forbidden`);
      }
    }
  });

  return violations;
}

export function inspectRbacClaimsBoundary(sources) {
  const violations = [];
  const rulesResult = inspectAuditLogsRuleBoundary(sources.rulesSource);
  violations.push(...rulesResult.violations);
  violations.push(...inspectAuthorizationAst(sources.authorizationSource));
  violations.push(...inspectRequireAuthAst(sources.requireAuthSource));
  violations.push(...inspectAuditLogsRouteAst(sources.auditLogsSource));
  violations.push(...inspectServerAuditMountAst(sources.serverSource));

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    rulesVersion: rulesResult.rulesVersion,
  };
}

function runCli() {
  const result = inspectRbacClaimsBoundary({
    rulesSource: readFileSync('firestore.rules', 'utf8'),
    authorizationSource: readFileSync('src/server/authorization.ts', 'utf8'),
    requireAuthSource: readFileSync('src/server/middleware/requireAuth.ts', 'utf8'),
    auditLogsSource: readFileSync('src/server/routes/auditLogs.ts', 'utf8'),
    serverSource: readFileSync('server.ts', 'utf8'),
  });
  if (!result.ok) {
    for (const v of result.violations) logError(`RBAC BOUNDARY FAIL: ${v}`);
    process.exit(1);
  }
  log(`RBAC custom-claims boundary: PASS (AST verified; rules_version=${result.rulesVersion})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli();
}
