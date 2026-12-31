/**
 * AST Static Security Gate: AI Provider Boundary & Restricted Call-Site Enforcement
 * (FIND-02, CR-01, CR-03, RR-02, FINDING-03, F3-ADV-01..04)
 *
 * Uses the TypeScript Compiler API AST (never regex comment stripping) with an
 * ECMA-262 §10.2.11 lexical-scope and BindingId resolver to inspect all production
 * source files under `src/`, `functions/`, and `server.ts`.
 *
 * Enforced invariants:
 * - `@google/genai` `GoogleGenAI` construction/import/alias/destructuring/star-reexport/
 *   bracket access/ImportEquals/createRequire is permitted ONLY in `src/server/aiBudget.ts`.
 * - `createMandatorySafetyAI` import/alias/destructuring/re-export/export-smuggling/
 *   call/bracket access is permitted ONLY in `src/server/aiBudget.ts` and
 *   `src/server/safetyService.ts`. Inside `src/server/safetyService.ts`, whole-file
 *   lexical-scope-aware confinement permits `createMandatorySafetyAI` exclusively in
 *   its `./aiBudget` import specifier and as the initializer of a non-exported local
 *   variable inside the unique top-level `assessSafetyMessage()`, whose created client
 *   instance (and aliases) may only be used for `ai.models.generateContent({ ... })`
 *   directly in `assessSafetyMessage()` or inside a callback passed directly to the
 *   statically verified `beantworte()` binding imported from `src/server/kiAufruf.ts`.
 * - `requestOpenAiFallback` import/alias/destructuring/re-export/call/bracket access
 *   is permitted ONLY in `src/server/aiBudget.ts` and `src/server/openAiFallback.ts`.
 * - Generic `skipConsent` identifiers/properties/destructuring/assignment-destructuring/
 *   bracket keys are forbidden everywhere (including dead branches, unused functions,
 *   and lines with URLs).
 * - BindingId-aware fixed-point alias propagation tracks declarations, re-assignments
 *   (`=`, `??=`, `||=`, `&&=`), parameter defaults, binding-element defaults,
 *   assignment-destructuring defaults, recursive nested destructuring, `throw`/`catch`,
 *   control-flow branches, comma expressions, ESM/CommonJS `node:module` (incl.
 *   `.default` & `Module._load` / `module.constructor._load`), dynamic
 *   `import('node:module')`, `process.getBuiltinModule('node:module')`,
 *   `globalThis.require`, `module.require`, `process.mainModule.require`,
 *   `require.call/apply/bind`, and `Reflect.apply`.
 * - Fails closed on missing required core files in CLI audit mode, TypeScript parse
 *   errors, unsupported scoping constructs (`with`, Annex-B non-block function
 *   declarations, parameter/body lexical collisions), non-literal module specifiers,
 *   computed bracket access on restricted/loader receivers, escaping module-loader
 *   references, and every resource bound overflow.
 *
 * Honest scope boundary:
 * - This is a syntactic and lexical-scope TypeScript AST check, NOT a whole-program
 *   interprocedural dataflow or runtime verifier (e.g., it cannot prove properties of
 *   arbitrary runtime `Reflect`/`Proxy`/`eval`/`vm` indirection or external package
 *   mutation).
 */
import { error as logError, log as logInfo } from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const GOOGLE_GENAI_ALLOWLIST = new Set(['src/server/aiBudget.ts']);
const MANDATORY_SAFETY_AI_ALLOWLIST = new Set([
  'src/server/aiBudget.ts',
  'src/server/safetyService.ts',
]);
const OPENAI_FALLBACK_ALLOWLIST = new Set([
  'src/server/aiBudget.ts',
  'src/server/openAiFallback.ts',
]);
const RETIRED_LEGACY_MODULES = [
  'src/server/translation.ts',
  'src/services/geminiCacheService.ts',
];
export const REQUIRED_CORE_FILES = [
  'server.ts',
  'src/server/aiBudget.ts',
  'src/server/safetyService.ts',
  'src/server/kiAufruf.ts',
];

const MAX_ALIAS_ITERATIONS = 64;
const MAX_EXPR_DEPTH = 12;
const MAX_VALUE_BRANCHES = 64;
const MAX_STRING_EVAL_DEPTH = 32;
const MAX_DESTRUCTURE_DEPTH = 16;
const MAX_SCOPE_DEPTH = 64;
const MAX_PARAM_BINDINGS = 64;

const TAG_GOOGLE_GENAI = 'GOOGLE_GENAI';
const TAG_MANDATORY_SAFETY = 'MANDATORY_SAFETY';
const TAG_SAFETY_CLIENT = 'SAFETY_CLIENT';
const TAG_OPENAI_FALLBACK = 'OPENAI_FALLBACK';
const TAG_RESTRICTED_NS = 'RESTRICTED_NS';
const TAG_CREATE_REQUIRE = 'CREATE_REQUIRE_FN';
const TAG_NODE_MODULE_NS = 'NODE_MODULE_NS';
const TAG_REQUIRE_FN = 'REQUIRE_FN';
const TAG_GET_BUILTIN = 'GET_BUILTIN_FN';
const TAG_PROCESS_OBJ = 'PROCESS_OBJ';
const TAG_REFLECT_OBJ = 'REFLECT_OBJ';
const TAG_GLOBAL_OBJ = 'GLOBAL_OBJ';
const TAG_MODULE_INSTANCE = 'MODULE_INSTANCE';

const LOADER_ESCAPE_TAGS = new Set([
  TAG_NODE_MODULE_NS,
  TAG_CREATE_REQUIRE,
  TAG_GET_BUILTIN,
  TAG_REQUIRE_FN,
]);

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

function unwrapAwait(expr) {
  let cur = unwrap(expr);
  while (cur && ts.isAwaitExpression(cur)) {
    cur = unwrap(cur.expression);
  }
  return cur;
}

function isAssignmentOperatorKind(kind) {
  return (
    kind === ts.SyntaxKind.EqualsToken
    || kind === ts.SyntaxKind.BarBarEqualsToken
    || kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
    || kind === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

/**
 * Evaluates simple static string expressions with bounded recursion depth.
 */
function evalStaticString(expr, limitState = null, depth = 0) {
  if (depth > MAX_STRING_EVAL_DEPTH) {
    if (limitState) limitState.stringDepthExceeded = true;
    return null;
  }
  const target = unwrap(expr);
  if (!target) return null;
  if (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target)) return target.text;
  if (ts.isTemplateExpression(target)) {
    let out = target.head.text;
    for (const span of target.templateSpans) {
      const part = evalStaticString(span.expression, limitState, depth + 1);
      if (part === null) return null;
      out += part + span.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evalStaticString(target.left, limitState, depth + 1);
    const right = evalStaticString(target.right, limitState, depth + 1);
    if (left !== null && right !== null) return left + right;
  }
  return null;
}

function isGoogleGenAiModule(modSpec) {
  return modSpec === '@google/genai' || modSpec.startsWith('@google/genai/');
}

function isOpenAiFallbackModule(modSpec) {
  return /(?:^|\/)openAiFallback(?:\.[cm]?[jt]s)?$/.test(modSpec);
}

function isAiBudgetModule(modSpec) {
  return /(?:^|\/)aiBudget(?:\.[cm]?[jt]s)?$/.test(modSpec);
}

function isNodeModuleBuiltin(modSpec) {
  return modSpec === 'node:module' || modSpec === 'module';
}

function isNodeProcessBuiltin(modSpec) {
  return modSpec === 'node:process' || modSpec === 'process';
}

function isKiAufrufModule(modSpec) {
  return /(?:^|\/)kiAufruf(?:\.[cm]?[jt]s)?$/.test(modSpec);
}

function propertyNameText(nameNode, limitState = null) {
  if (!nameNode) return null;
  if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNoSubstitutionTemplateLiteral(nameNode)) {
    return nameNode.text;
  }
  if (ts.isComputedPropertyName(nameNode)) {
    return evalStaticString(nameNode.expression, limitState);
  }
  return null;
}

function memberAccessKey(node, limitState = null) {
  const target = unwrap(node);
  if (!target) return null;
  if (ts.isPropertyAccessExpression(target)) {
    return { recv: unwrap(target.expression), key: target.name.text, isComputed: false };
  }
  if (ts.isElementAccessExpression(target)) {
    return { recv: unwrap(target.expression), key: evalStaticString(target.argumentExpression, limitState), isComputed: true };
  }
  return null;
}

/**
 * Returns true ONLY when `node` sits strictly in an assignment-destructuring target
 * (LHS) position such as `cr` in `({ createRequire: cr } = mod)` or `a` in
 * `({ x: a = require } = {})`, and NEVER returns true for default-value RHS
 * expressions (`require` in `({ x: a = require } = {})`) or for the enclosing
 * `BinaryExpression(a = require)` itself.
 */
function isAssignmentDestructuringTarget(node) {
  let cur = node;
  if (cur && ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    // A `target = defaultExpr` element is NOT itself a pure LHS target because its
    // RHS default expression is evaluated as a runtime value.
    return false;
  }
  while (cur && cur.parent) {
    const p = cur.parent;
    if (ts.isParenthesizedExpression(p)) {
      cur = p;
      continue;
    }
    if (ts.isPropertyAssignment(p) && p.initializer === cur) {
      cur = p;
      continue;
    }
    if (ts.isShorthandPropertyAssignment(p) && p.name === cur) {
      cur = p;
      continue;
    }
    if (ts.isSpreadAssignment(p) || ts.isSpreadElement(p)) {
      cur = p;
      continue;
    }
    if (ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p)) {
      cur = p;
      continue;
    }
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (p.left === cur) {
        const unwrappedCur = unwrap(cur);
        if (unwrappedCur && (ts.isObjectLiteralExpression(unwrappedCur) || ts.isArrayLiteralExpression(unwrappedCur))) {
          return true;
        }
        cur = p;
        continue;
      }
      return false;
    }
    return false;
  }
  return false;
}

function isTransparentWrapperNode(node) {
  return Boolean(
    node
    && (
      ts.isParenthesizedExpression(node)
      || ts.isAsExpression(node)
      || ts.isNonNullExpression(node)
      || ts.isTypeAssertionExpression(node)
      || (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(node))
    ),
  );
}

function walkUpTransparentWrappers(node) {
  let child = node;
  let parent = node?.parent ?? null;
  while (parent && isTransparentWrapperNode(parent) && parent.expression === child) {
    child = parent;
    parent = parent.parent ?? null;
  }
  return { effectiveParent: parent, effectiveChild: child };
}

function walkAst(node, visitor) {
  if (!node) return;
  visitor(node);
  ts.forEachChild(node, (child) => walkAst(child, visitor));
}

function scriptKindFor(filePath) {
  if (filePath.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (filePath.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(filePath)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function isTestFile(relPath) {
  return /\.(test|spec)\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(relPath);
}

function isFunctionLikeNode(node) {
  return Boolean(
    node
    && (
      ts.isFunctionDeclaration(node)
      || ts.isFunctionExpression(node)
      || ts.isArrowFunction(node)
      || ts.isMethodDeclaration(node)
      || ts.isGetAccessorDeclaration(node)
      || ts.isSetAccessorDeclaration(node)
      || ts.isConstructorDeclaration(node)
    ),
  );
}

function isTypeOnlyPosition(node) {
  let cur = node;
  while (cur && cur.parent) {
    const p = cur.parent;
    if (
      ts.isTypeNode(p)
      || ts.isTypeAliasDeclaration(p)
      || ts.isInterfaceDeclaration(p)
      || ts.isTypeParameterDeclaration(p)
    ) {
      return true;
    }
    if (
      (ts.isAsExpression(p) || ts.isTypeAssertionExpression(p))
      && p.type === cur
    ) {
      return true;
    }
    if (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(p) && p.type === cur) {
      return true;
    }
    if (ts.isImportClause(p) && p.isTypeOnly) return true;
    if (ts.isImportSpecifier(p) && p.isTypeOnly) return true;
    if (ts.isExportDeclaration(p) && p.isTypeOnly) return true;
    if (ts.isExportSpecifier(p) && p.isTypeOnly) return true;
    cur = p;
  }
  return false;
}

/**
 * Collects all binding leaf identifiers from a BindingName (Identifier,
 * ObjectBindingPattern, ArrayBindingPattern) with bounded destructuring depth.
 */
function collectBindingLeafIdentifiers(bindingName, out, limitState, depth = 0) {
  if (!bindingName) return;
  if (depth > MAX_DESTRUCTURE_DEPTH) {
    limitState.destructureDepthExceeded = true;
    return;
  }
  if (ts.isIdentifier(bindingName)) {
    out.push(bindingName);
    return;
  }
  if (ts.isObjectBindingPattern(bindingName) || ts.isArrayBindingPattern(bindingName)) {
    for (const el of bindingName.elements) {
      if (ts.isOmittedExpression(el)) continue;
      collectBindingLeafIdentifiers(el.name, out, limitState, depth + 1);
    }
  }
}

/**
 * Implements ECMA-262 ContainsExpression(formals): true iff any formal parameter
 * or nested BindingElement in `parameters` has an initializer or ComputedPropertyName.
 */
function formalsContainExpression(parameters, limitState) {
  let found = false;
  const checkBinding = (bindingName, depth) => {
    if (!bindingName || found) return;
    if (depth > MAX_DESTRUCTURE_DEPTH) {
      limitState.destructureDepthExceeded = true;
      return;
    }
    if (ts.isObjectBindingPattern(bindingName) || ts.isArrayBindingPattern(bindingName)) {
      for (const el of bindingName.elements) {
        if (ts.isOmittedExpression(el)) continue;
        if (el.initializer) {
          found = true;
          return;
        }
        if (el.propertyName && ts.isComputedPropertyName(el.propertyName)) {
          found = true;
          return;
        }
        checkBinding(el.name, depth + 1);
      }
    }
  };
  for (const param of parameters) {
    if (param.initializer) return true;
    checkBinding(param.name, 0);
    if (found) return true;
  }
  return false;
}

function isLexicalVarList(declList) {
  const flags = declList.flags;
  if (flags & ts.NodeFlags.Let) return true;
  if (flags & ts.NodeFlags.Const) return true;
  if (ts.NodeFlags.Using && (flags & ts.NodeFlags.Using)) return true;
  if (ts.NodeFlags.AwaitUsing && (flags & ts.NodeFlags.AwaitUsing)) return true;
  return false;
}

/**
 * Builds an ECMA-262 §10.2.11 lexical scope tree and BindingId table for `sf`.
 *
 * Explicitly models:
 * - `hasParameterExpressions = ContainsExpression(formals)` branching
 * - Pre-registered formal parameter bindings with left-to-right `initOrder` TDZ
 * - `functionNames` precedence in BOTH branches (last-declaration-wins; no
 *   parameter-to-body tag copy when a direct-body FunctionDeclaration shares the name)
 * - Strict-mode `lexEnv === varEnv` with early-error collision detection
 * - Hoisted `var` vs block-scoped `let`/`const`/`class`/nested `FunctionDeclaration`
 * - `CatchClause` bindings and `try -> catch` throw-propagation links
 * - Fail-closed diagnostics for `with`, Annex-B non-block function declarations,
 *   early-error collisions, and scope/parameter/destructuring depth overflows.
 */
function buildLexicalScopeTree(sf, file, limitState) {
  let nextScopeId = 1;
  let nextBindingId = 1;
  const scopeErrors = [];
  const bindingsById = new Map();
  const nodeToScope = new Map();
  const declNodeToBinding = new Map();
  const paramInitOrderByExprRoot = new Map();
  const paramCopyEdges = []; // { fromId, toId }

  const createScope = (kind, parent, ownerNode, depth) => {
    if (depth > MAX_SCOPE_DEPTH) {
      limitState.scopeDepthExceeded = true;
    }
    const scope = {
      id: `s${nextScopeId++}`,
      kind, // 'file' | 'fn_expr_name' | 'param' | 'fn' | 'body' | 'block' | 'catch'
      parent,
      ownerNode,
      depth,
      bindings: new Map(), // name -> Binding
      varTarget: null,
    };
    scope.varTarget = (kind === 'file' || kind === 'fn' || kind === 'body')
      ? scope
      : (parent?.varTarget ?? scope);
    return scope;
  };

  const defineBinding = (scope, name, declKind, declNode, extra = {}) => {
    const id = `${file}::${scope.id}::${name}#${nextBindingId++}`;
    const binding = {
      id,
      name,
      scopeId: scope.id,
      scopeKind: scope.kind,
      declKind, // 'import' | 'param' | 'var' | 'fn_decl' | 'lex' | 'catch' | 'fn_expr_name'
      declNode,
      initOrder: extra.initOrder ?? null,
      bodyEntryProvenance: extra.bodyEntryProvenance ?? { kind: declKind },
    };
    scope.bindings.set(name, binding);
    bindingsById.set(id, binding);
    if (declNode) declNodeToBinding.set(declNode, binding);
    return binding;
  };

  const collectVarDeclsInFunctionBody = (bodyNode, outVarDecls) => {
    const visit = (node) => {
      if (!node) return;
      if (node !== bodyNode && isFunctionLikeNode(node)) return;
      if (ts.isVariableDeclarationList(node) && !isLexicalVarList(node)) {
        for (const decl of node.declarations) {
          const leaves = [];
          collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
          for (const leaf of leaves) {
            outVarDecls.push({ name: leaf.text, leaf, declList: node });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(bodyNode);
  };

  const fileScope = createScope('file', null, sf, 0);
  nodeToScope.set(sf, fileScope);

  // Pre-register top-level imports, top-level FunctionDeclarations (last-decl-wins),
  // top-level vars, and top-level lexical declarations in fileScope.
  const fileFnDecls = new Map();
  const fileLexNames = new Set();
  const fileVarNames = new Set();
  const fileImportNames = new Set();

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && !stmt.importClause?.isTypeOnly) {
      const clause = stmt.importClause;
      if (clause?.name) {
        fileImportNames.add(clause.name.text);
        defineBinding(fileScope, clause.name.text, 'import', clause.name);
      }
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        const name = clause.namedBindings.name.text;
        fileImportNames.add(name);
        defineBinding(fileScope, name, 'import', clause.namedBindings.name);
      }
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if (el.isTypeOnly) continue;
          fileImportNames.add(el.name.text);
          defineBinding(fileScope, el.name.text, 'import', el.name);
        }
      }
    } else if (ts.isImportEqualsDeclaration(stmt)) {
      fileImportNames.add(stmt.name.text);
      defineBinding(fileScope, stmt.name.text, 'import', stmt.name);
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      fileFnDecls.set(stmt.name.text, stmt);
      fileVarNames.add(stmt.name.text);
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      fileLexNames.add(stmt.name.text);
      defineBinding(fileScope, stmt.name.text, 'lex', stmt.name);
    } else if (ts.isEnumDeclaration(stmt)) {
      fileLexNames.add(stmt.name.text);
      defineBinding(fileScope, stmt.name.text, 'lex', stmt.name);
    } else if (ts.isVariableStatement(stmt)) {
      const lex = isLexicalVarList(stmt.declarationList);
      for (const decl of stmt.declarationList.declarations) {
        const leaves = [];
        collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
        for (const leaf of leaves) {
          if (lex) {
            fileLexNames.add(leaf.text);
            if (!fileScope.bindings.has(leaf.text)) {
              defineBinding(fileScope, leaf.text, 'lex', leaf);
            }
          } else {
            fileVarNames.add(leaf.text);
            if (!fileScope.bindings.has(leaf.text)) {
              defineBinding(fileScope, leaf.text, 'var', leaf);
            } else {
              declNodeToBinding.set(leaf, fileScope.bindings.get(leaf.text));
            }
          }
        }
      }
    }
  }
  // Hoist `var` from nested blocks at file level
  const topLevelNestedVars = [];
  for (const stmt of sf.statements) {
    if (!isFunctionLikeNode(stmt)) collectVarDeclsInFunctionBody(stmt, topLevelNestedVars);
  }
  for (const item of topLevelNestedVars) {
    fileVarNames.add(item.name);
    if (!fileScope.bindings.has(item.name)) {
      defineBinding(fileScope, item.name, 'var', item.leaf);
    } else {
      declNodeToBinding.set(item.leaf, fileScope.bindings.get(item.name));
    }
  }
  for (const [fnName, fnStmt] of fileFnDecls.entries()) {
    if (fileScope.bindings.has(fnName)) {
      const existing = fileScope.bindings.get(fnName);
      existing.bodyEntryProvenance = { kind: 'fn_decl', declNode: fnStmt };
      declNodeToBinding.set(fnStmt.name, existing);
    } else {
      defineBinding(fileScope, fnName, 'fn_decl', fnStmt.name, {
        bodyEntryProvenance: { kind: 'fn_decl', declNode: fnStmt },
      });
    }
  }

  const registerBlockLexDecls = (statements, blockScope) => {
    for (const stmt of statements) {
      if (ts.isVariableStatement(stmt) && isLexicalVarList(stmt.declarationList)) {
        for (const decl of stmt.declarationList.declarations) {
          const leaves = [];
          collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
          for (const leaf of leaves) {
            if (!blockScope.bindings.has(leaf.text)) {
              defineBinding(blockScope, leaf.text, 'lex', leaf);
            } else {
              declNodeToBinding.set(leaf, blockScope.bindings.get(leaf.text));
            }
          }
        }
      } else if (ts.isClassDeclaration(stmt) && stmt.name) {
        if (!blockScope.bindings.has(stmt.name.text)) {
          defineBinding(blockScope, stmt.name.text, 'lex', stmt.name);
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
        // Strict-mode nested block FunctionDeclaration is block-scoped.
        if (!blockScope.bindings.has(stmt.name.text)) {
          defineBinding(blockScope, stmt.name.text, 'fn_decl', stmt.name, {
            bodyEntryProvenance: { kind: 'fn_decl', declNode: stmt },
          });
        } else {
          const existing = blockScope.bindings.get(stmt.name.text);
          existing.bodyEntryProvenance = { kind: 'fn_decl', declNode: stmt };
          declNodeToBinding.set(stmt.name, existing);
        }
      }
    }
  };

  const checkVarHoistBlockCollisions = (varLeaf, currentScope) => {
    let cur = currentScope;
    while (cur && cur !== cur.varTarget) {
      const existing = cur.bindings.get(varLeaf.text);
      if (existing && (existing.declKind === 'lex' || existing.declKind === 'fn_decl' || existing.declKind === 'catch')) {
        scopeErrors.push(`${file}: var declaration "${varLeaf.text}" collides with enclosing block lexical/catch binding (ECMA-262 early error, fail-closed)`);
        return;
      }
      cur = cur.parent;
    }
  };

  const buildNode = (node, currentScope) => {
    if (!node) return;
    if (limitState.scopeDepthExceeded) return;

    if (ts.isWithStatement(node)) {
      scopeErrors.push(`${file}: "with" statement is unsupported and fails closed on lexical scope analysis`);
      return;
    }

    // Annex-B non-block FunctionDeclaration (e.g. `if (cond) function f() {}`)
    if (
      ts.isFunctionDeclaration(node)
      && node.body
      && node.parent
      && !ts.isSourceFile(node.parent)
      && !ts.isBlock(node.parent)
      && !ts.isModuleBlock(node.parent)
      && !ts.isCaseClause(node.parent)
      && !ts.isDefaultClause(node.parent)
    ) {
      scopeErrors.push(`${file}: non-block FunctionDeclaration "${node.name?.text ?? '<anonymous>'}" (Annex-B) fails closed`);
    }

    if (isFunctionLikeNode(node)) {
      let outerForFn = currentScope;
      if (ts.isFunctionExpression(node) && node.name) {
        const fnExprScope = createScope('fn_expr_name', currentScope, node, currentScope.depth + 1);
        defineBinding(fnExprScope, node.name.text, 'fn_expr_name', node.name);
        outerForFn = fnExprScope;
      }

      // Collect all formal parameter leaves with left-to-right initOrder
      const paramLeaves = [];
      for (const param of node.parameters) {
        const leavesForParam = [];
        collectBindingLeafIdentifiers(param.name, leavesForParam, limitState, 0);
        for (const leaf of leavesForParam) {
          paramLeaves.push({ leaf, param });
        }
      }
      if (paramLeaves.length > MAX_PARAM_BINDINGS) {
        limitState.paramBindingsExceeded = true;
      }

      const hasParamExprs = formalsContainExpression(node.parameters, limitState);
      const paramBindingNames = new Set(paramLeaves.map((p) => p.leaf.text));

      // Collect direct-body FunctionDeclarations (last-declaration-wins),
      // direct-body lexical declarations, and hoisted body var declarations.
      const functionDeclsByName = new Map();
      const bodyLexDecls = [];
      const bodyVarDecls = [];

      if (node.body) {
        if (ts.isBlock(node.body)) {
          for (const stmt of node.body.statements) {
            if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
              functionDeclsByName.set(stmt.name.text, stmt);
            } else if (ts.isClassDeclaration(stmt) && stmt.name) {
              bodyLexDecls.push({ name: stmt.name.text, leaf: stmt.name });
            } else if (ts.isVariableStatement(stmt) && isLexicalVarList(stmt.declarationList)) {
              for (const decl of stmt.declarationList.declarations) {
                const leaves = [];
                collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
                for (const leaf of leaves) bodyLexDecls.push({ name: leaf.text, leaf });
              }
            }
          }
          collectVarDeclsInFunctionBody(node.body, bodyVarDecls);
        }
      }

      const bodyLexNames = new Set(bodyLexDecls.map((d) => d.name));
      const bodyVarNames = new Set(bodyVarDecls.map((d) => d.name));
      for (const fnName of functionDeclsByName.keys()) bodyVarNames.add(fnName);

      // ECMA-262 Early Errors: parameter/body lexical collision & var/lexical collision
      for (const name of bodyLexNames) {
        if (paramBindingNames.has(name)) {
          scopeErrors.push(`${file}: parameter "${name}" collides with direct-body lexical declaration (ECMA-262 early error, fail-closed)`);
        } else if (bodyVarNames.has(name)) {
          scopeErrors.push(`${file}: var/function declaration "${name}" collides with direct-body lexical declaration (ECMA-262 early error, fail-closed)`);
        }
      }

      let paramScope;
      let bodyScope;

      if (hasParamExprs) {
        // ECMA-262 §10.2.11 Steps 27.b-f, 28, 33: separate paramEnv and body varEnv (= lexEnv in strict mode)
        paramScope = createScope('param', outerForFn, node, outerForFn.depth + 1);
        for (let i = 0; i < paramLeaves.length; i += 1) {
          const { leaf } = paramLeaves[i];
          if (!paramScope.bindings.has(leaf.text)) {
            defineBinding(paramScope, leaf.text, 'param', leaf, {
              initOrder: i,
              bodyEntryProvenance: { kind: 'param' },
            });
          } else {
            declNodeToBinding.set(leaf, paramScope.bindings.get(leaf.text));
          }
        }

        bodyScope = createScope('body', paramScope, node.body ?? node, paramScope.depth + 1);
        // Step 27.f.i.1 + Step 33: varDeclaredNames with functionNames precedence
        for (const v of bodyVarDecls) {
          if (bodyScope.bindings.has(v.name)) {
            declNodeToBinding.set(v.leaf, bodyScope.bindings.get(v.name));
            continue;
          }
          if (functionDeclsByName.has(v.name)) {
            // functionNames takes precedence — NO param-to-body copy edge!
            defineBinding(bodyScope, v.name, 'fn_decl', v.leaf, {
              bodyEntryProvenance: { kind: 'fn_decl', declNode: functionDeclsByName.get(v.name) },
            });
          } else if (paramScope.bindings.has(v.name)) {
            const pBinding = paramScope.bindings.get(v.name);
            const bBinding = defineBinding(bodyScope, v.name, 'var', v.leaf, {
              bodyEntryProvenance: { kind: 'param_copy', fromBindingId: pBinding.id },
            });
            paramCopyEdges.push({ fromId: pBinding.id, toId: bBinding.id });
          } else {
            defineBinding(bodyScope, v.name, 'var', v.leaf, {
              bodyEntryProvenance: { kind: 'var_undefined' },
            });
          }
        }
        for (const [fnName, fnStmt] of functionDeclsByName.entries()) {
          if (bodyScope.bindings.has(fnName)) {
            const existing = bodyScope.bindings.get(fnName);
            existing.bodyEntryProvenance = { kind: 'fn_decl', declNode: fnStmt };
            declNodeToBinding.set(fnStmt.name, existing);
          } else {
            defineBinding(bodyScope, fnName, 'fn_decl', fnStmt.name, {
              bodyEntryProvenance: { kind: 'fn_decl', declNode: fnStmt },
            });
          }
        }
        for (const lex of bodyLexDecls) {
          if (!bodyScope.bindings.has(lex.name)) {
            defineBinding(bodyScope, lex.name, 'lex', lex.leaf);
          } else {
            declNodeToBinding.set(lex.leaf, bodyScope.bindings.get(lex.name));
          }
        }
      } else {
        // ECMA-262 §10.2.11 Steps 27.a, 28, 33: single fnEnv (= paramEnv = varEnv = lexEnv in strict mode)
        paramScope = createScope('fn', outerForFn, node, outerForFn.depth + 1);
        bodyScope = paramScope;
        for (let i = 0; i < paramLeaves.length; i += 1) {
          const { leaf } = paramLeaves[i];
          if (!paramScope.bindings.has(leaf.text)) {
            defineBinding(paramScope, leaf.text, 'param', leaf, {
              initOrder: i,
              bodyEntryProvenance: { kind: 'param' },
            });
          } else {
            declNodeToBinding.set(leaf, paramScope.bindings.get(leaf.text));
          }
        }
        for (const v of bodyVarDecls) {
          if (bodyScope.bindings.has(v.name)) {
            declNodeToBinding.set(v.leaf, bodyScope.bindings.get(v.name));
          } else {
            defineBinding(bodyScope, v.name, 'var', v.leaf, {
              bodyEntryProvenance: { kind: 'var_undefined' },
            });
          }
        }
        // Step 33: Direct-body FunctionDeclaration overwrites same-named parameter BEFORE body runs
        for (const [fnName, fnStmt] of functionDeclsByName.entries()) {
          const overwroteParam = paramBindingNames.has(fnName);
          if (bodyScope.bindings.has(fnName)) {
            const existing = bodyScope.bindings.get(fnName);
            existing.bodyEntryProvenance = {
              kind: overwroteParam ? 'fn_decl_overwrites_param' : 'fn_decl',
              declNode: fnStmt,
              overwroteParam,
            };
            declNodeToBinding.set(fnStmt.name, existing);
          } else {
            defineBinding(bodyScope, fnName, 'fn_decl', fnStmt.name, {
              bodyEntryProvenance: { kind: 'fn_decl', declNode: fnStmt, overwroteParam: false },
            });
          }
        }
        for (const lex of bodyLexDecls) {
          if (!bodyScope.bindings.has(lex.name)) {
            defineBinding(bodyScope, lex.name, 'lex', lex.leaf);
          } else {
            declNodeToBinding.set(lex.leaf, bodyScope.bindings.get(lex.name));
          }
        }
      }

      nodeToScope.set(node, paramScope);
      // Walk formal parameters in `paramScope`, recording left-to-right initOrder for TDZ
      let currentParamOrder = 0;
      const walkParamPattern = (pNode) => {
        if (!pNode) return;
        nodeToScope.set(pNode, paramScope);
        if (ts.isIdentifier(pNode)) {
          currentParamOrder += 1;
          return;
        }
        if (ts.isObjectBindingPattern(pNode) || ts.isArrayBindingPattern(pNode)) {
          for (const el of pNode.elements) {
            if (ts.isOmittedExpression(el)) continue;
            nodeToScope.set(el, paramScope);
            if (el.propertyName && ts.isComputedPropertyName(el.propertyName)) {
              paramInitOrderByExprRoot.set(el.propertyName.expression, currentParamOrder);
              buildNode(el.propertyName.expression, paramScope);
            }
            if (el.initializer) {
              paramInitOrderByExprRoot.set(el.initializer, currentParamOrder);
              buildNode(el.initializer, paramScope);
            }
            walkParamPattern(el.name);
          }
        }
      };
      for (const param of node.parameters) {
        nodeToScope.set(param, paramScope);
        if (param.initializer) {
          paramInitOrderByExprRoot.set(param.initializer, currentParamOrder);
          buildNode(param.initializer, paramScope);
        }
        walkParamPattern(param.name);
      }

      // Walk body in `bodyScope`
      if (node.body) {
        nodeToScope.set(node.body, bodyScope);
        if (ts.isBlock(node.body)) {
          for (const stmt of node.body.statements) {
            buildNode(stmt, bodyScope);
          }
        } else {
          buildNode(node.body, bodyScope);
        }
      }
      return;
    }

    // Nested Block (NOT direct function body, which was already handled above)
    if (ts.isBlock(node) && !isFunctionLikeNode(node.parent)) {
      const blockScope = createScope('block', currentScope, node, currentScope.depth + 1);
      nodeToScope.set(node, blockScope);
      registerBlockLexDecls(node.statements, blockScope);
      for (const stmt of node.statements) {
        buildNode(stmt, blockScope);
      }
      return;
    }

    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const loopScope = createScope('block', currentScope, node, currentScope.depth + 1);
      nodeToScope.set(node, loopScope);
      if (node.initializer && ts.isVariableDeclarationList(node.initializer) && isLexicalVarList(node.initializer)) {
        for (const decl of node.initializer.declarations) {
          const leaves = [];
          collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
          for (const leaf of leaves) {
            if (!loopScope.bindings.has(leaf.text)) defineBinding(loopScope, leaf.text, 'lex', leaf);
          }
        }
      }
      ts.forEachChild(node, (child) => buildNode(child, loopScope));
      return;
    }

    if (ts.isSwitchStatement(node)) {
      nodeToScope.set(node, currentScope);
      buildNode(node.expression, currentScope);
      const switchScope = createScope('block', currentScope, node.caseBlock, currentScope.depth + 1);
      nodeToScope.set(node.caseBlock, switchScope);
      for (const clause of node.caseBlock.clauses) {
        registerBlockLexDecls(clause.statements, switchScope);
      }
      for (const clause of node.caseBlock.clauses) {
        nodeToScope.set(clause, switchScope);
        if (ts.isCaseClause(clause)) buildNode(clause.expression, switchScope);
        for (const stmt of clause.statements) buildNode(stmt, switchScope);
      }
      return;
    }

    if (ts.isCatchClause(node)) {
      const catchScope = createScope('catch', currentScope, node, currentScope.depth + 1);
      nodeToScope.set(node, catchScope);
      if (node.variableDeclaration) {
        const leaves = [];
        collectBindingLeafIdentifiers(node.variableDeclaration.name, leaves, limitState, 0);
        for (const leaf of leaves) {
          defineBinding(catchScope, leaf.text, 'catch', leaf);
        }
        buildNode(node.variableDeclaration, catchScope);
      }
      if (node.block) {
        nodeToScope.set(node.block, catchScope);
        registerBlockLexDecls(node.block.statements, catchScope);
        for (const stmt of node.block.statements) buildNode(stmt, catchScope);
      }
      return;
    }

    // Check var-hoisting collisions against intermediate block lexical declarations
    if (ts.isVariableDeclarationList(node) && !isLexicalVarList(node)) {
      for (const decl of node.declarations) {
        const leaves = [];
        collectBindingLeafIdentifiers(decl.name, leaves, limitState, 0);
        for (const leaf of leaves) {
          checkVarHoistBlockCollisions(leaf, currentScope);
        }
      }
    }

    nodeToScope.set(node, currentScope);
    ts.forEachChild(node, (child) => buildNode(child, currentScope));
  };

  for (const stmt of sf.statements) {
    buildNode(stmt, fileScope);
  }

  const findEnclosingScope = (node) => {
    let cur = node;
    while (cur) {
      if (nodeToScope.has(cur)) return nodeToScope.get(cur);
      cur = cur.parent;
    }
    return fileScope;
  };

  const findParamInitOrder = (node, targetParamScope) => {
    let cur = node;
    while (cur) {
      if (paramInitOrderByExprRoot.has(cur)) {
        const rootScope = findEnclosingScope(cur);
        if (rootScope === targetParamScope) return paramInitOrderByExprRoot.get(cur);
      }
      // Stop if we cross a nested function boundary (a closure inside a default runs later)
      if (isFunctionLikeNode(cur) && nodeToScope.get(cur) !== targetParamScope) {
        return null;
      }
      cur = cur.parent;
    }
    return null;
  };

  const resolveBinding = (identNode) => {
    if (!identNode || !ts.isIdentifier(identNode)) return { binding: null, isParamTdz: false };
    if (declNodeToBinding.has(identNode)) {
      return { binding: declNodeToBinding.get(identNode), isParamTdz: false };
    }
    let scope = findEnclosingScope(identNode);
    const name = identNode.text;
    while (scope) {
      if (scope.bindings.has(name)) {
        const binding = scope.bindings.get(name);
        let isParamTdz = false;
        if (binding.declKind === 'param' && binding.initOrder !== null && (scope.kind === 'param' || scope.kind === 'fn')) {
          const evalOrder = findParamInitOrder(identNode, scope);
          if (evalOrder !== null && binding.initOrder >= evalOrder) {
            isParamTdz = true;
          }
        }
        return { binding, isParamTdz };
      }
      scope = scope.parent;
    }
    return { binding: null, isParamTdz: false };
  };

  return {
    fileScope,
    bindingsById,
    declNodeToBinding,
    paramCopyEdges,
    scopeErrors,
    resolveBinding,
    findEnclosingScope,
  };
}

/**
 * Statically verifies `src/server/kiAufruf.ts` using lexical BindingId resolution
 * so that `safetyService.ts` may pass the `(_signal) => ai.models.generateContent(...)`
 * callback exclusively to a verified `beantworte()` implementation that never
 * stores, returns, exports, shadows, reads via `arguments`, or forwards the callback
 * to an unverified helper.
 */
function verifyBeantworteImplementation(normalizedFilesMap) {
  const kiSource = normalizedFilesMap.get('src/server/kiAufruf.ts');
  if (typeof kiSource !== 'string') {
    return { ok: false, reason: 'src/server/kiAufruf.ts is missing from audit input' };
  }
  const kiSf = ts.createSourceFile('src/server/kiAufruf.ts', kiSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diags = kiSf.parseDiagnostics ?? [];
  if (diags.length > 0) {
    const msg = ts.flattenDiagnosticMessageText(diags[0].messageText, ' ');
    return { ok: false, reason: `src/server/kiAufruf.ts parse error: ${msg}` };
  }

  const kiLimits = {
    exprDepthExceeded: false,
    valueBranchesExceeded: false,
    stringDepthExceeded: false,
    destructureDepthExceeded: false,
    scopeDepthExceeded: false,
    paramBindingsExceeded: false,
  };
  const kiScope = buildLexicalScopeTree(kiSf, 'src/server/kiAufruf.ts', kiLimits);
  if (kiScope.scopeErrors.length > 0 || kiLimits.scopeDepthExceeded || kiLimits.destructureDepthExceeded || kiLimits.paramBindingsExceeded) {
    return { ok: false, reason: kiScope.scopeErrors[0] ?? 'src/server/kiAufruf.ts lexical scope limit exceeded' };
  }

  // Exact top-level `aiRequest` import BindingId(s) from `./aiBudget`
  const aiRequestBindingIds = new Set();
  for (const stmt of kiSf.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    const modSpec = evalStaticString(stmt.moduleSpecifier) ?? '';
    if (!isAiBudgetModule(modSpec)) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        const orig = (el.propertyName ?? el.name).text;
        if (orig === 'aiRequest') {
          const b = kiScope.declNodeToBinding.get(el.name);
          if (b) aiRequestBindingIds.add(b.id);
        }
      }
    }
  }

  const beantworteFns = [];
  const rufeKiFns = [];
  for (const stmt of kiSf.statements) {
    if (!ts.isFunctionDeclaration(stmt) || !stmt.name || !stmt.body) continue;
    if (stmt.name.text === 'beantworte') {
      const exported = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      if (exported) beantworteFns.push(stmt);
    } else if (stmt.name.text === 'rufeKi') {
      rufeKiFns.push(stmt);
    }
  }

  if (beantworteFns.length !== 1) {
    return { ok: false, reason: 'unique exported function beantworte(endpunkt, aufruf, ...) not found in src/server/kiAufruf.ts' };
  }
  const beantworteFn = beantworteFns[0];
  if (
    beantworteFn.parameters.length < 2
    || !ts.isIdentifier(beantworteFn.parameters[1].name)
    || beantworteFn.parameters.some((p) => Boolean(p.dotDotDotToken))
  ) {
    return { ok: false, reason: 'exported function beantworte(endpunkt, aufruf, ...) has unsupported parameter shape in src/server/kiAufruf.ts' };
  }
  const beantworteCbBinding = kiScope.declNodeToBinding.get(beantworteFn.parameters[1].name);
  if (!beantworteCbBinding) {
    return { ok: false, reason: 'unable to resolve callback BindingId in beantworte()' };
  }
  const topRufeKiFn = rufeKiFns.length === 1 ? rufeKiFns[0] : null;
  const topRufeKiBinding = topRufeKiFn ? kiScope.declNodeToBinding.get(topRufeKiFn.name) : null;

  let forwardsToRufeKi = false;
  let beantworteViolation = null;

  walkAst(beantworteFn.body, (node) => {
    if (beantworteViolation) return;
    if (!ts.isIdentifier(node) || isTypeOnlyPosition(node)) return;
    const parent = node.parent;
    if (parent && ts.isPropertyAssignment(parent) && parent.name === node) return;
    if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) return;

    // Ban `arguments` access inside beantworte (prevents `arguments[1]` callback exfiltration)
    if (node.text === 'arguments') {
      beantworteViolation = 'beantworte() must not reference "arguments" (fail-closed against callback exfiltration)';
      return;
    }

    const { binding } = kiScope.resolveBinding(node);
    if (!binding || binding.id !== beantworteCbBinding.id) return;
    if (!parent) {
      beantworteViolation = `beantworte() unexpected callback reference "${node.text}"`;
      return;
    }
    // Allowed: direct call `aufruf(...)`
    if (ts.isCallExpression(parent) && unwrap(parent.expression) === node) return;
    // Allowed: direct arg 0 to the exact top-level `rufeKi` BindingId
    if (
      ts.isCallExpression(parent)
      && parent.arguments.length >= 1
      && parent.arguments[0] === node
      && ts.isIdentifier(unwrap(parent.expression))
    ) {
      const calleeResolved = kiScope.resolveBinding(unwrap(parent.expression));
      if (topRufeKiBinding && calleeResolved.binding?.id === topRufeKiBinding.id) {
        forwardsToRufeKi = true;
        return;
      }
      beantworteViolation = 'beantworte() forwards callback to shadowed or non-top-level rufeKi binding';
      return;
    }
    beantworteViolation = `beantworte() allows callback parameter "${node.text}" to escape or forward to unverified target`;
  });

  if (beantworteViolation) return { ok: false, reason: beantworteViolation };

  if (forwardsToRufeKi) {
    if (
      !topRufeKiFn
      || topRufeKiFn.parameters.length < 1
      || !ts.isIdentifier(topRufeKiFn.parameters[0].name)
      || topRufeKiFn.parameters.some((p) => Boolean(p.dotDotDotToken))
    ) {
      return { ok: false, reason: 'unique same-file function rufeKi(aufruf, ...) not found in src/server/kiAufruf.ts' };
    }
    const rufeCbBinding = kiScope.declNodeToBinding.get(topRufeKiFn.parameters[0].name);
    if (!rufeCbBinding) {
      return { ok: false, reason: 'unable to resolve callback BindingId in rufeKi()' };
    }
    const allowedThunkBindingIds = new Set();
    let rufeViolation = null;

    walkAst(topRufeKiFn.body, (node) => {
      if (rufeViolation) return;
      if (!ts.isIdentifier(node) || isTypeOnlyPosition(node)) return;
      const parent = node.parent;
      if (parent && ts.isPropertyAssignment(parent) && parent.name === node) return;
      if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) return;

      if (node.text === 'arguments') {
        rufeViolation = 'rufeKi() must not reference "arguments" (fail-closed against callback exfiltration)';
        return;
      }

      const { binding } = kiScope.resolveBinding(node);
      if (!binding || binding.id !== rufeCbBinding.id) return;
      if (!parent) {
        rufeViolation = `rufeKi() unexpected callback reference "${node.text}"`;
        return;
      }
      if (!ts.isCallExpression(parent) || unwrap(parent.expression) !== node) {
        rufeViolation = `rufeKi() allows callback parameter "${node.text}" to escape without direct invocation`;
        return;
      }
      const enclosingFns = [];
      let cur = parent.parent;
      while (cur && cur !== topRufeKiFn) {
        if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur) || ts.isFunctionDeclaration(cur)) {
          enclosingFns.push(cur);
        }
        cur = cur.parent;
      }
      if (enclosingFns.length === 0) return;
      if (enclosingFns.length === 1) {
        const thunkFn = enclosingFns[0];
        if (
          ts.isArrowFunction(thunkFn)
          && thunkFn.parameters.length === 0
          && !ts.isBlock(thunkFn.body)
          && unwrap(thunkFn.body) === parent
          && thunkFn.parent
          && ts.isVariableDeclaration(thunkFn.parent)
          && thunkFn.parent.initializer === thunkFn
          && ts.isIdentifier(thunkFn.parent.name)
        ) {
          const varStmt = thunkFn.parent.parent?.parent;
          const exported = Boolean(varStmt?.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
          const thunkBinding = kiScope.declNodeToBinding.get(thunkFn.parent.name);
          if (!exported && thunkBinding) {
            allowedThunkBindingIds.add(thunkBinding.id);
            return;
          }
        }
      }
      rufeViolation = `rufeKi() wraps callback parameter "${node.text}" in an unverified closure`;
    });

    if (rufeViolation) return { ok: false, reason: rufeViolation };

    if (allowedThunkBindingIds.size > 0) {
      walkAst(topRufeKiFn.body, (node) => {
        if (rufeViolation) return;
        if (!ts.isIdentifier(node) || isTypeOnlyPosition(node)) return;
        const parent = node.parent;
        if (parent && ts.isPropertyAssignment(parent) && parent.name === node) return;
        if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) return;
        const { binding } = kiScope.resolveBinding(node);
        if (!binding || !allowedThunkBindingIds.has(binding.id)) return;
        if (!parent) {
          rufeViolation = `rufeKi() unexpected callback thunk reference "${node.text}"`;
          return;
        }
        if (ts.isVariableDeclaration(parent) && parent.name === node) return;
        if (ts.isCallExpression(parent) && unwrap(parent.expression) === node) return;
        // Allowed: direct arg 1 of `aiRequest.run(..., invoke)` where `aiRequest` resolves to exact `./aiBudget` import BindingId
        if (
          ts.isCallExpression(parent)
          && parent.arguments.length >= 2
          && parent.arguments[1] === node
          && ts.isPropertyAccessExpression(unwrap(parent.expression))
          && unwrap(parent.expression).name.text === 'run'
          && ts.isIdentifier(unwrap(unwrap(parent.expression).expression))
        ) {
          const recvResolved = kiScope.resolveBinding(unwrap(unwrap(parent.expression).expression));
          if (recvResolved.binding && aiRequestBindingIds.has(recvResolved.binding.id)) {
            return;
          }
          rufeViolation = 'rufeKi() forwards callback thunk to shadowed or non-aiBudget aiRequest binding';
          return;
        }
        rufeViolation = `rufeKi() allows callback thunk "${node.text}" to escape`;
      });
    }

    if (rufeViolation) return { ok: false, reason: rufeViolation };
  }

  return { ok: true, reason: null };
}

function isDirectInsideTargetFunction(node, targetFnDecl) {
  if (!targetFnDecl) return false;
  let cur = node?.parent;
  while (cur) {
    if (cur === targetFnDecl) return true;
    if (
      ts.isFunctionDeclaration(cur)
      || ts.isArrowFunction(cur)
      || ts.isFunctionExpression(cur)
      || ts.isMethodDeclaration(cur)
      || ts.isClassDeclaration(cur)
      || ts.isClassExpression(cur)
    ) {
      return false;
    }
    cur = cur.parent;
  }
  return false;
}

function enclosingFunctionsUpToTarget(node, targetFnDecl) {
  const fns = [];
  if (!targetFnDecl) return { inside: false, enclosingFns: fns };
  let cur = node?.parent;
  while (cur) {
    if (cur === targetFnDecl) return { inside: true, enclosingFns: fns };
    if (
      ts.isFunctionDeclaration(cur)
      || ts.isMethodDeclaration(cur)
      || ts.isClassDeclaration(cur)
      || ts.isClassExpression(cur)
    ) {
      return { inside: false, enclosingFns: fns };
    }
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) {
      fns.push(cur);
    }
    cur = cur.parent;
  }
  return { inside: false, enclosingFns: fns };
}

export function inspectAiProviderBoundary(
  filesMap,
  { existingLegacyFiles = [], requireCoreFiles = false, collectionErrors = [] } = {},
) {
  const failures = [];

  for (const err of collectionErrors) {
    failures.push(err);
  }
  for (const legacy of existingLegacyFiles) {
    failures.push(`${legacy}: retired legacy AI provider module still exists`);
  }

  if (!filesMap || typeof filesMap !== 'object' || Array.isArray(filesMap)) {
    failures.push('audit input filesMap must be a plain object (fail-closed)');
    return [...new Set(failures)];
  }

  const normalizedFilesMap = new Map();
  for (const [rawPath, source] of Object.entries(filesMap)) {
    normalizedFilesMap.set(rawPath.replaceAll('\\', '/'), source);
  }

  if (requireCoreFiles) {
    if (normalizedFilesMap.size === 0) {
      failures.push('AI provider boundary audit corpus is empty (fail-closed)');
    }
    for (const coreFile of REQUIRED_CORE_FILES) {
      const content = normalizedFilesMap.get(coreFile);
      if (typeof content !== 'string' || content.length === 0) {
        failures.push(`${coreFile}: required core boundary file is missing or unreadable (fail-closed)`);
      }
    }
  }

  let cachedBeantworteCheck = null;
  const getBeantworteCheck = () => {
    if (cachedBeantworteCheck === null) {
      cachedBeantworteCheck = verifyBeantworteImplementation(normalizedFilesMap);
    }
    return cachedBeantworteCheck;
  };

  for (const [file, source] of normalizedFilesMap.entries()) {
    if (isTestFile(file)) continue;

    if (typeof source !== 'string') {
      failures.push(`${file}: source must be a string`);
      continue;
    }

    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKindFor(file));
    const diagnostics = sf.parseDiagnostics ?? [];
    if (diagnostics.length > 0) {
      const msg = ts.flattenDiagnosticMessageText(diagnostics[0].messageText, ' ');
      failures.push(`${file}: TypeScript parse error (fail-closed): ${msg}`);
      continue;
    }

    const googleGenAiAllowed = GOOGLE_GENAI_ALLOWLIST.has(file);
    const mandatorySafetyAllowed = MANDATORY_SAFETY_AI_ALLOWLIST.has(file);
    const openAiFallbackAllowed = OPENAI_FALLBACK_ALLOWLIST.has(file);

    const limitState = {
      exprDepthExceeded: false,
      valueBranchesExceeded: false,
      stringDepthExceeded: false,
      destructureDepthExceeded: false,
      scopeDepthExceeded: false,
      paramBindingsExceeded: false,
    };

    const scopeTree = buildLexicalScopeTree(sf, file, limitState);
    for (const sErr of scopeTree.scopeErrors) failures.push(sErr);

    // BindingId -> Set<TAG_*>
    const tagsByBindingId = new Map();
    const getBindingTags = (bindingId) => {
      if (!bindingId) return null;
      let set = tagsByBindingId.get(bindingId);
      if (!set) {
        set = new Set();
        tagsByBindingId.set(bindingId, set);
      }
      return set;
    };
    const addTagToBindingId = (bindingId, tag) => {
      if (!bindingId || !tag) return false;
      const set = getBindingTags(bindingId);
      if (set.has(tag)) return false;
      set.add(tag);
      return true;
    };
    const addTagsToBindingId = (bindingId, tags) => {
      let changed = false;
      for (const tag of tags) {
        if (addTagToBindingId(bindingId, tag)) changed = true;
      }
      return changed;
    };

    // Exact BindingIds for safetyService.ts confinement
    const safetyBeantworteBindingIds = new Set();
    const safetyFactoryBindingIds = new Set();
    const safetyClientBindingIds = new Set();

    const getIdentTags = (identNode) => {
      const out = new Set();
      if (!identNode || !ts.isIdentifier(identNode)) return out;
      const { binding, isParamTdz } = scopeTree.resolveBinding(identNode);
      if (isParamTdz) {
        // Uninitialized parameter reference (TDZ): never attribute to an outer/global binding.
        return out;
      }
      if (binding) {
        const stored = tagsByBindingId.get(binding.id);
        if (stored) {
          for (const t of stored) out.add(t);
        }
        return out;
      }
      // Free / global identifier resolution
      const name = identNode.text;
      if (name === 'require') out.add(TAG_REQUIRE_FN);
      else if (name === 'process') out.add(TAG_PROCESS_OBJ);
      else if (name === 'Reflect') out.add(TAG_REFLECT_OBJ);
      else if (name === 'globalThis' || name === 'global') out.add(TAG_GLOBAL_OBJ);
      else if (name === 'module') out.add(TAG_MODULE_INSTANCE);
      else if (name === 'GoogleGenAI') out.add(TAG_GOOGLE_GENAI);
      else if (name === 'createMandatorySafetyAI') out.add(TAG_MANDATORY_SAFETY);
      else if (name === 'requestOpenAiFallback') out.add(TAG_OPENAI_FALLBACK);
      else if (name === 'createRequire') out.add(TAG_CREATE_REQUIRE);
      return out;
    };

    const identHasTag = (identNode, tag) => getIdentTags(identNode).has(tag);

    const containsSecurityRelevantSyntax = (rootNode) => {
      if (!rootNode) return false;
      const stack = [rootNode];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur) continue;
        if (cur.kind === ts.SyntaxKind.ImportKeyword) return true;
        if (ts.isIdentifier(cur)) {
          const t = cur.text;
          const tags = getIdentTags(cur);
          if (
            t === 'globalThis'
            || t === 'global'
            || t === 'module'
            || t === 'getBuiltinModule'
            || t === 'createRequire'
            || t === 'require'
            || t === '_load'
            || tags.has(TAG_GOOGLE_GENAI)
            || tags.has(TAG_MANDATORY_SAFETY)
            || tags.has(TAG_SAFETY_CLIENT)
            || tags.has(TAG_OPENAI_FALLBACK)
            || tags.has(TAG_RESTRICTED_NS)
            || tags.has(TAG_CREATE_REQUIRE)
            || tags.has(TAG_NODE_MODULE_NS)
            || tags.has(TAG_REQUIRE_FN)
            || tags.has(TAG_GET_BUILTIN)
            || tags.has(TAG_REFLECT_OBJ)
            || tags.has(TAG_MODULE_INSTANCE)
          ) {
            return true;
          }
          if (tags.has(TAG_PROCESS_OBJ)) {
            const p = cur.parent;
            const isBenignProcessEnv = Boolean(
              p && ts.isPropertyAccessExpression(p) && p.expression === cur && p.name.text === 'env',
            );
            if (!isBenignProcessEnv) return true;
          }
        }
        ts.forEachChild(cur, (child) => {
          stack.push(child);
        });
      }
      return false;
    };

    const collectValueBranches = (expr, out = [], depth = 0, rootExpr = expr) => {
      if (depth > MAX_EXPR_DEPTH) {
        if (containsSecurityRelevantSyntax(rootExpr)) {
          limitState.exprDepthExceeded = true;
        }
        return out;
      }
      if (out.length >= MAX_VALUE_BRANCHES) {
        if (containsSecurityRelevantSyntax(rootExpr)) {
          limitState.valueBranchesExceeded = true;
        }
        return out;
      }
      const target = unwrapAwait(expr);
      if (!target) return out;
      if (ts.isConditionalExpression(target)) {
        collectValueBranches(target.whenTrue, out, depth + 1, rootExpr);
        collectValueBranches(target.whenFalse, out, depth + 1, rootExpr);
        return out;
      }
      if (ts.isBinaryExpression(target)) {
        const op = target.operatorToken.kind;
        if (op === ts.SyntaxKind.CommaToken) {
          collectValueBranches(target.right, out, depth + 1, rootExpr);
          return out;
        }
        if (
          op === ts.SyntaxKind.BarBarToken
          || op === ts.SyntaxKind.AmpersandAmpersandToken
          || op === ts.SyntaxKind.QuestionQuestionToken
        ) {
          collectValueBranches(target.left, out, depth + 1, rootExpr);
          collectValueBranches(target.right, out, depth + 1, rootExpr);
          return out;
        }
        if (op === ts.SyntaxKind.EqualsToken) {
          // F3-ADV-02: Evaluate assignment RHS as the resulting expression value
          collectValueBranches(target.right, out, depth + 1, rootExpr);
          return out;
        }
        if (
          op === ts.SyntaxKind.BarBarEqualsToken
          || op === ts.SyntaxKind.AmpersandAmpersandEqualsToken
          || op === ts.SyntaxKind.QuestionQuestionEqualsToken
        ) {
          collectValueBranches(target.left, out, depth + 1, rootExpr);
          collectValueBranches(target.right, out, depth + 1, rootExpr);
          return out;
        }
      }
      if (out.length >= MAX_VALUE_BRANCHES) {
        if (containsSecurityRelevantSyntax(rootExpr)) {
          limitState.valueBranchesExceeded = true;
        }
        return out;
      }
      out.push(target);
      return out;
    };

    const anyValueBranch = (expr, predicate, depth = 0) => {
      if (depth > MAX_EXPR_DEPTH) {
        if (containsSecurityRelevantSyntax(expr)) {
          limitState.exprDepthExceeded = true;
        }
        return false;
      }
      const branches = collectValueBranches(expr, [], 0, expr);
      for (const b of branches) {
        if (predicate(b, depth + 1)) return true;
      }
      return false;
    };

    const checkRestrictedModuleSpecifier = (modSpec, kindLabel) => {
      if (modSpec === null) {
        failures.push(`${file}: ${kindLabel} with non-literal module specifier fails closed on AI provider boundary`);
        return null;
      }
      if (isGoogleGenAiModule(modSpec) && !googleGenAiAllowed) {
        failures.push(`${file}: ${kindLabel}("@google/genai") is forbidden outside src/server/aiBudget.ts`);
        return 'restricted';
      }
      if (isOpenAiFallbackModule(modSpec) && !openAiFallbackAllowed) {
        failures.push(`${file}: ${kindLabel}("...openAiFallback") is forbidden outside src/server/aiBudget.ts`);
        return 'restricted';
      }
      if (isAiBudgetModule(modSpec) && !googleGenAiAllowed) {
        failures.push(`${file}: ${kindLabel}("...aiBudget") is forbidden; use explicit static named imports`);
        return 'restricted';
      }
      if (isNodeModuleBuiltin(modSpec)) return 'node_module';
      if (isNodeProcessBuiltin(modSpec)) return 'node_process';
      return 'other';
    };

    const isGlobalObjectExpr = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_GLOBAL_OBJ)) return true;
      const member = memberAccessKey(target, limitState);
      return Boolean(member && isGlobalObjectExpr(member.recv, nextDepth) && (member.key === 'globalThis' || member.key === 'global'));
    }, depth);

    const isProcessExpr = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_PROCESS_OBJ)) return true;
      const member = memberAccessKey(target, limitState);
      return Boolean(member && isGlobalObjectExpr(member.recv, nextDepth) && member.key === 'process');
    }, depth);

    const isReflectExpr = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_REFLECT_OBJ)) return true;
      const member = memberAccessKey(target, limitState);
      return Boolean(member && isGlobalObjectExpr(member.recv, nextDepth) && member.key === 'Reflect');
    }, depth);

    const isModuleInstanceExpr = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_MODULE_INSTANCE)) return true;
      const member = memberAccessKey(target, limitState);
      return Boolean(member && member.key === 'mainModule' && isProcessExpr(member.recv, nextDepth));
    }, depth);

    const isReflectApplyCall = (callNode, depth = 0) => {
      if (!callNode || !ts.isCallExpression(callNode) || callNode.arguments.length < 1) return false;
      return anyValueBranch(callNode.expression, (callee, nextDepth) => {
        const member = memberAccessKey(callee, limitState);
        return Boolean(member && isReflectExpr(member.recv, nextDepth) && member.key === 'apply');
      }, depth);
    };

    const isGetBuiltinModuleCallee = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_GET_BUILTIN)) return true;
      const member = memberAccessKey(target, limitState);
      if (member && isProcessExpr(member.recv, nextDepth) && member.key === 'getBuiltinModule') return true;
      if (ts.isCallExpression(target)) {
        return anyValueBranch(target.expression, (callee, d2) => {
          const callMember = memberAccessKey(callee, limitState);
          return Boolean(callMember && callMember.key === 'bind' && isGetBuiltinModuleCallee(callMember.recv, d2));
        }, nextDepth);
      }
      return false;
    }, depth);

    const isNodeModuleExpr = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_NODE_MODULE_NS)) return true;
      const member = memberAccessKey(target, limitState);
      if (member) {
        // F3-ADV-03: node:module `.default` property and `module.constructor` (`Module` class)
        if (member.key === 'default' && isNodeModuleExpr(member.recv, nextDepth)) return true;
        if (member.key === 'constructor' && isModuleInstanceExpr(member.recv, nextDepth)) return true;
      }
      if (ts.isCallExpression(target)) {
        return anyValueBranch(target.expression, (callee, d2) => {
          if (callee.kind === ts.SyntaxKind.ImportKeyword && target.arguments.length >= 1) {
            const mod = evalStaticString(target.arguments[0], limitState);
            if (mod !== null && isNodeModuleBuiltin(mod)) return true;
          }
          if (isGetBuiltinModuleCallee(callee, d2) && target.arguments.length >= 1) {
            const mod = evalStaticString(target.arguments[0], limitState);
            if (mod !== null && isNodeModuleBuiltin(mod)) return true;
          }
          const callMember = memberAccessKey(callee, limitState);
          if (callMember && (callMember.key === 'call' || callMember.key === 'apply') && isGetBuiltinModuleCallee(callMember.recv, d2)) {
            const argMod = callMember.key === 'call'
              ? (target.arguments.length >= 2 ? evalStaticString(target.arguments[1], limitState) : null)
              : (target.arguments.length >= 2 && ts.isArrayLiteralExpression(unwrap(target.arguments[1])) && unwrap(target.arguments[1]).elements.length >= 1
                ? evalStaticString(unwrap(target.arguments[1]).elements[0], limitState)
                : null);
            if (argMod !== null && isNodeModuleBuiltin(argMod)) return true;
          }
          if (isDirectRequireCallee(callee, d2) && target.arguments.length >= 1) {
            const mod = evalStaticString(target.arguments[0], limitState);
            if (mod !== null && isNodeModuleBuiltin(mod)) return true;
          }
          return false;
        }, nextDepth);
      }
      return false;
    }, depth);

    const isCreateRequireCallee = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_CREATE_REQUIRE)) return true;
      const member = memberAccessKey(target, limitState);
      if (member && member.key === 'createRequire' && isNodeModuleExpr(member.recv, nextDepth)) return true;
      if (ts.isCallExpression(target)) {
        return anyValueBranch(target.expression, (callee, d2) => {
          const callMember = memberAccessKey(callee, limitState);
          return Boolean(callMember && callMember.key === 'bind' && isCreateRequireCallee(callMember.recv, d2));
        }, nextDepth);
      }
      return false;
    }, depth);

    const isCreateRequireFactoryCall = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (!ts.isCallExpression(target)) return false;
      if (isCreateRequireCallee(target.expression, nextDepth)) return true;
      const indirectFactory = anyValueBranch(target.expression, (callee, d2) => {
        const callMember = memberAccessKey(callee, limitState);
        return Boolean(callMember && (callMember.key === 'call' || callMember.key === 'apply') && isCreateRequireCallee(callMember.recv, d2));
      }, nextDepth);
      if (indirectFactory) return true;
      if (isReflectApplyCall(target, nextDepth) && isCreateRequireCallee(target.arguments[0], nextDepth)) {
        return true;
      }
      return false;
    }, depth);

    const isDirectRequireCallee = (expr, depth = 0) => anyValueBranch(expr, (target, nextDepth) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_REQUIRE_FN)) return true;
      if (isCreateRequireFactoryCall(target, nextDepth)) return true;
      const member = memberAccessKey(target, limitState);
      if (member) {
        if (member.key === 'require') {
          if (isGlobalObjectExpr(member.recv, nextDepth)) return true;
          if (isNodeModuleExpr(member.recv, nextDepth)) return true;
          if (isModuleInstanceExpr(member.recv, nextDepth)) return true;
        }
        // F3-ADV-03: Module._load / module.constructor._load / mod.default._load
        if (member.key === '_load' && isNodeModuleExpr(member.recv, nextDepth)) {
          return true;
        }
      }
      if (ts.isCallExpression(target)) {
        return anyValueBranch(target.expression, (callee, d2) => {
          const callMember = memberAccessKey(callee, limitState);
          return Boolean(callMember && callMember.key === 'bind' && isDirectRequireCallee(callMember.recv, d2));
        }, nextDepth);
      }
      return false;
    }, depth);

    const isRestrictedNsExpr = (expr, depth = 0) => anyValueBranch(expr, (target) => (
      Boolean(ts.isIdentifier(target) && identHasTag(target, TAG_RESTRICTED_NS))
    ), depth);

    const isSafetyClientExpr = (expr, depth = 0) => file === 'src/server/safetyService.ts' && anyValueBranch(expr, (target) => {
      if (ts.isIdentifier(target) && identHasTag(target, TAG_SAFETY_CLIENT)) return true;
      if (ts.isCallExpression(target)) {
        const callee = unwrap(target.expression);
        if (callee && ts.isIdentifier(callee) && identHasTag(callee, TAG_MANDATORY_SAFETY)) return true;
      }
      return false;
    }, depth);

    const computeExprTags = (expr, depth = 0) => {
      const tags = new Set();
      if (!expr || depth > MAX_EXPR_DEPTH) {
        if (expr && depth > MAX_EXPR_DEPTH && containsSecurityRelevantSyntax(expr)) {
          limitState.exprDepthExceeded = true;
        }
        return tags;
      }
      for (const branch of collectValueBranches(expr, [], 0, expr)) {
        if (ts.isIdentifier(branch)) {
          for (const t of getIdentTags(branch)) tags.add(t);
        }
        if (isGlobalObjectExpr(branch, depth + 1)) tags.add(TAG_GLOBAL_OBJ);
        if (isProcessExpr(branch, depth + 1)) tags.add(TAG_PROCESS_OBJ);
        if (isReflectExpr(branch, depth + 1)) tags.add(TAG_REFLECT_OBJ);
        if (isModuleInstanceExpr(branch, depth + 1)) tags.add(TAG_MODULE_INSTANCE);
        if (isGetBuiltinModuleCallee(branch, depth + 1)) tags.add(TAG_GET_BUILTIN);
        if (isNodeModuleExpr(branch, depth + 1)) tags.add(TAG_NODE_MODULE_NS);
        if (isCreateRequireCallee(branch, depth + 1)) tags.add(TAG_CREATE_REQUIRE);
        if (isDirectRequireCallee(branch, depth + 1)) tags.add(TAG_REQUIRE_FN);
        if (isRestrictedNsExpr(branch, depth + 1)) tags.add(TAG_RESTRICTED_NS);
        if (isSafetyClientExpr(branch, depth + 1)) tags.add(TAG_SAFETY_CLIENT);
      }
      return tags;
    };

    const tagsForPropertyOf = (srcTags, propKey) => {
      const out = new Set();
      if (srcTags.has(TAG_SAFETY_CLIENT)) out.add(TAG_SAFETY_CLIENT);
      if (srcTags.has(TAG_RESTRICTED_NS)) out.add(TAG_RESTRICTED_NS);
      if (srcTags.has(TAG_NODE_MODULE_NS)) {
        if (propKey === 'createRequire') out.add(TAG_CREATE_REQUIRE);
        if (propKey === 'require' || propKey === '_load') out.add(TAG_REQUIRE_FN);
        if (propKey === 'default') out.add(TAG_NODE_MODULE_NS);
      }
      if (srcTags.has(TAG_PROCESS_OBJ)) {
        if (propKey === 'getBuiltinModule') out.add(TAG_GET_BUILTIN);
        if (propKey === 'mainModule') out.add(TAG_MODULE_INSTANCE);
      }
      if (srcTags.has(TAG_MODULE_INSTANCE)) {
        if (propKey === 'require') out.add(TAG_REQUIRE_FN);
        if (propKey === 'constructor') out.add(TAG_NODE_MODULE_NS);
      }
      if (srcTags.has(TAG_GLOBAL_OBJ)) {
        if (propKey === 'require') out.add(TAG_REQUIRE_FN);
        if (propKey === 'process') out.add(TAG_PROCESS_OBJ);
        if (propKey === 'Reflect') out.add(TAG_REFLECT_OBJ);
        if (propKey === 'globalThis' || propKey === 'global') out.add(TAG_GLOBAL_OBJ);
      }
      return out;
    };

    const requireLabelFor = (expr) => {
      const target = unwrap(expr);
      if (!target) return 'require()';
      if (ts.isIdentifier(target)) {
        return target.text === 'require' ? 'require()' : `require/createRequire alias "${target.text}()"`;
      }
      if (isCreateRequireFactoryCall(target)) return 'createRequire()()';
      const member = memberAccessKey(target, limitState);
      if (member && member.key === 'require' && isGlobalObjectExpr(member.recv)) return 'globalThis.require()';
      if (member && member.key === '_load' && isNodeModuleExpr(member.recv)) return 'Module._load()';
      return 'require()';
    };

    const checkDestructuredRestrictedProp = (propKey, localIdent, contextLabel) => {
      const localName = localIdent && ts.isIdentifier(localIdent) ? localIdent.text : null;
      const resolvedBinding = localIdent && ts.isIdentifier(localIdent) ? scopeTree.resolveBinding(localIdent).binding : null;
      if (propKey && /skipconsent/i.test(propKey)) {
        failures.push(`${file}: ${contextLabel} skipConsent ("${propKey}") is forbidden`);
      }
      if (propKey === 'GoogleGenAI') {
        if (resolvedBinding) addTagToBindingId(resolvedBinding.id, TAG_GOOGLE_GENAI);
        if (!googleGenAiAllowed) {
          failures.push(`${file}: ${contextLabel} GoogleGenAI (as "${localName ?? propKey}") must stay behind src/server/aiBudget.ts`);
        }
      }
      if (propKey === 'createMandatorySafetyAI') {
        if (resolvedBinding) {
          addTagToBindingId(resolvedBinding.id, TAG_MANDATORY_SAFETY);
          if (file === 'src/server/safetyService.ts') safetyFactoryBindingIds.add(resolvedBinding.id);
        }
        if (!mandatorySafetyAllowed) {
          failures.push(`${file}: ${contextLabel} createMandatorySafetyAI (as "${localName ?? propKey}") is strictly restricted to src/server/safetyService.ts`);
        }
      }
      if (propKey === 'requestOpenAiFallback') {
        if (resolvedBinding) addTagToBindingId(resolvedBinding.id, TAG_OPENAI_FALLBACK);
        if (!openAiFallbackAllowed) {
          failures.push(`${file}: ${contextLabel} requestOpenAiFallback (as "${localName ?? propKey}") must stay behind src/server/aiBudget.ts`);
        }
      }
    };

    // Pass 1: Seed tags on imports, ImportEqualsDeclaration, and audit star/named re-exports.
    walkAst(sf, (stmt) => {
      if (ts.isImportDeclaration(stmt)) {
        const modSpec = evalStaticString(stmt.moduleSpecifier, limitState) ?? '';
        const clause = stmt.importClause;
        if (clause?.isTypeOnly) return;

        if (clause?.name) {
          const b = scopeTree.declNodeToBinding.get(clause.name);
          if (isNodeModuleBuiltin(modSpec) && b) addTagToBindingId(b.id, TAG_NODE_MODULE_NS);
          if (isNodeProcessBuiltin(modSpec) && b) addTagToBindingId(b.id, TAG_PROCESS_OBJ);
          if (isGoogleGenAiModule(modSpec) && !googleGenAiAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: default import of @google/genai is forbidden outside src/server/aiBudget.ts`);
          }
          if (isOpenAiFallbackModule(modSpec) && !openAiFallbackAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: default import of openAiFallback is forbidden outside src/server/aiBudget.ts`);
          }
          if (isAiBudgetModule(modSpec) && !googleGenAiAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: default import of aiBudget is forbidden; use explicit named imports`);
          }
        }

        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            if (el.isTypeOnly) continue;
            const orig = (el.propertyName ?? el.name).text;
            const local = el.name.text;
            const b = scopeTree.declNodeToBinding.get(el.name);
            if (isNodeModuleBuiltin(modSpec) && orig === 'createRequire' && b) {
              addTagToBindingId(b.id, TAG_CREATE_REQUIRE);
            }
            if (isNodeModuleBuiltin(modSpec) && orig === '_load' && b) {
              addTagToBindingId(b.id, TAG_REQUIRE_FN);
            }
            if (isNodeModuleBuiltin(modSpec) && orig === 'default' && b) {
              addTagToBindingId(b.id, TAG_NODE_MODULE_NS);
            }
            if (isNodeProcessBuiltin(modSpec) && orig === 'getBuiltinModule' && b) {
              addTagToBindingId(b.id, TAG_GET_BUILTIN);
            }
            if (file === 'src/server/safetyService.ts' && isKiAufrufModule(modSpec) && orig === 'beantworte' && b) {
              safetyBeantworteBindingIds.add(b.id);
            }
            if (orig === 'GoogleGenAI') {
              if (b) addTagToBindingId(b.id, TAG_GOOGLE_GENAI);
              if (!googleGenAiAllowed) {
                failures.push(`${file}: importing GoogleGenAI (as "${local}") must stay behind src/server/aiBudget.ts`);
              }
            }
            if (orig === 'createMandatorySafetyAI') {
              if (b) {
                addTagToBindingId(b.id, TAG_MANDATORY_SAFETY);
                if (file === 'src/server/safetyService.ts') safetyFactoryBindingIds.add(b.id);
              }
              if (!mandatorySafetyAllowed) {
                failures.push(`${file}: importing createMandatorySafetyAI (as "${local}") is strictly restricted to src/server/safetyService.ts`);
              }
            }
            if (orig === 'requestOpenAiFallback') {
              if (b) addTagToBindingId(b.id, TAG_OPENAI_FALLBACK);
              if (!openAiFallbackAllowed) {
                failures.push(`${file}: importing requestOpenAiFallback (as "${local}") must stay behind src/server/aiBudget.ts`);
              }
            }
          }
        }

        if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          const nsName = clause.namedBindings.name.text;
          const b = scopeTree.declNodeToBinding.get(clause.namedBindings.name);
          if (isNodeModuleBuiltin(modSpec) && b) addTagToBindingId(b.id, TAG_NODE_MODULE_NS);
          if (isNodeProcessBuiltin(modSpec) && b) addTagToBindingId(b.id, TAG_PROCESS_OBJ);
          if (isGoogleGenAiModule(modSpec) && !googleGenAiAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: namespace import of @google/genai ("${nsName}") is forbidden outside src/server/aiBudget.ts`);
          }
          if (isOpenAiFallbackModule(modSpec) && !openAiFallbackAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: namespace import of openAiFallback ("${nsName}") is forbidden outside src/server/aiBudget.ts`);
          }
          if (isAiBudgetModule(modSpec) && !googleGenAiAllowed) {
            if (b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
            failures.push(`${file}: namespace import of aiBudget ("${nsName}") is forbidden to prevent destructuring/bracket bypass of createMandatorySafetyAI`);
          }
        }
      }

      if (ts.isImportEqualsDeclaration(stmt) && ts.isExternalModuleReference(stmt.moduleReference)) {
        const modSpec = evalStaticString(stmt.moduleReference.expression, limitState);
        const b = scopeTree.declNodeToBinding.get(stmt.name);
        const classification = checkRestrictedModuleSpecifier(modSpec, 'import = require()');
        if (classification === 'restricted' && b) addTagToBindingId(b.id, TAG_RESTRICTED_NS);
        else if (classification === 'node_module' && b) addTagToBindingId(b.id, TAG_NODE_MODULE_NS);
        else if (classification === 'node_process' && b) addTagToBindingId(b.id, TAG_PROCESS_OBJ);
      }

      if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
        const modSpec = stmt.moduleSpecifier ? (evalStaticString(stmt.moduleSpecifier, limitState) ?? '') : '';

        if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) {
          if (isGoogleGenAiModule(modSpec) && !googleGenAiAllowed) {
            failures.push(`${file}: star re-export of @google/genai is forbidden outside src/server/aiBudget.ts`);
          }
          if (isOpenAiFallbackModule(modSpec) && !openAiFallbackAllowed) {
            failures.push(`${file}: star re-export of openAiFallback is forbidden outside src/server/aiBudget.ts`);
          }
          if (isAiBudgetModule(modSpec)) {
            failures.push(`${file}: star re-export of aiBudget is forbidden to prevent re-exporting createMandatorySafetyAI`);
          }
        }

        if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            if (el.isTypeOnly) continue;
            const origNode = el.propertyName ?? el.name;
            const orig = origNode.text;
            const hasSafetyTag = !stmt.moduleSpecifier && identHasTag(origNode, TAG_MANDATORY_SAFETY);
            if (orig === 'GoogleGenAI' && !googleGenAiAllowed) {
              failures.push(`${file}: re-exporting GoogleGenAI is forbidden outside src/server/aiBudget.ts`);
            }
            if ((orig === 'createMandatorySafetyAI' || hasSafetyTag) && !mandatorySafetyAllowed) {
              failures.push(`${file}: re-exporting createMandatorySafetyAI is forbidden`);
            }
            if ((orig === 'createMandatorySafetyAI' || hasSafetyTag) && file === 'src/server/safetyService.ts') {
              failures.push(`${file}: safetyService.ts must not re-export createMandatorySafetyAI`);
            }
            if (orig === 'requestOpenAiFallback' && !openAiFallbackAllowed) {
              failures.push(`${file}: re-exporting requestOpenAiFallback is forbidden outside src/server/aiBudget.ts`);
            }
          }
        }
      }
    });

    // Pass 2: BindingId-aware bounded fixed-point tag propagation across declarations,
    // all assignment operators (=, ??=, ||=, &&=), parameter defaults, binding-element
    // defaults, assignment-destructuring defaults, recursive nested destructuring,
    // throw -> catch clauses, .then() callbacks, and ECMA-262 param_copy edges.
    const propagateTagsIntoPattern = (targetNode, srcTags, computedKeyErrors, depth = 0) => {
      if (depth > MAX_DESTRUCTURE_DEPTH) {
        limitState.destructureDepthExceeded = true;
        return false;
      }
      const target = unwrap(targetNode);
      if (!target) return false;
      let changed = false;

      if (ts.isIdentifier(target)) {
        const { binding } = scopeTree.resolveBinding(target);
        if (binding && srcTags.size > 0) {
          if (addTagsToBindingId(binding.id, srcTags)) changed = true;
          if (file === 'src/server/safetyService.ts') {
            if (srcTags.has(TAG_MANDATORY_SAFETY)) safetyFactoryBindingIds.add(binding.id);
            if (srcTags.has(TAG_SAFETY_CLIENT)) safetyClientBindingIds.add(binding.id);
          }
        }
        return changed;
      }

      const isSensitiveContainer =
        srcTags.has(TAG_NODE_MODULE_NS)
        || srcTags.has(TAG_PROCESS_OBJ)
        || srcTags.has(TAG_GLOBAL_OBJ)
        || srcTags.has(TAG_MODULE_INSTANCE)
        || srcTags.has(TAG_RESTRICTED_NS)
        || srcTags.has(TAG_SAFETY_CLIENT);

      if (ts.isObjectBindingPattern(target)) {
        for (const el of target.elements) {
          const isRest = Boolean(el.dotDotDotToken);
          const propKey = isRest
            ? null
            : (el.propertyName ? propertyNameText(el.propertyName, limitState) : (ts.isIdentifier(el.name) ? el.name.text : null));

          const elTags = new Set();
          if (isSensitiveContainer) {
            if (isRest) {
              if (srcTags.has(TAG_NODE_MODULE_NS)) elTags.add(TAG_NODE_MODULE_NS);
              if (srcTags.has(TAG_PROCESS_OBJ)) elTags.add(TAG_PROCESS_OBJ);
              if (srcTags.has(TAG_RESTRICTED_NS)) elTags.add(TAG_RESTRICTED_NS);
              if (srcTags.has(TAG_SAFETY_CLIENT)) elTags.add(TAG_SAFETY_CLIENT);
            } else if (propKey === null) {
              if (srcTags.has(TAG_NODE_MODULE_NS) || srcTags.has(TAG_PROCESS_OBJ) || srcTags.has(TAG_RESTRICTED_NS) || srcTags.has(TAG_MODULE_INSTANCE)) {
                computedKeyErrors.add(`${file}: computed non-literal destructuring key on restricted/module-loading object fails closed`);
              }
            } else {
              for (const t of tagsForPropertyOf(srcTags, propKey)) elTags.add(t);
            }
          }
          // F3-ADV-01: Propagate BindingElement default initializer tags!
          if (el.initializer) {
            for (const t of computeExprTags(el.initializer)) elTags.add(t);
          }
          if (propagateTagsIntoPattern(el.name, elTags, computedKeyErrors, depth + 1)) changed = true;
        }
        return changed;
      }

      if (ts.isArrayBindingPattern(target)) {
        for (const el of target.elements) {
          if (ts.isOmittedExpression(el)) continue;
          const elTags = new Set();
          if (srcTags.has(TAG_SAFETY_CLIENT)) elTags.add(TAG_SAFETY_CLIENT);
          if (el.initializer) {
            for (const t of computeExprTags(el.initializer)) elTags.add(t);
          }
          if (propagateTagsIntoPattern(el.name, elTags, computedKeyErrors, depth + 1)) changed = true;
        }
        return changed;
      }

      if (ts.isObjectLiteralExpression(target)) {
        for (const prop of target.properties) {
          if (ts.isSpreadAssignment(prop)) {
            const restTags = new Set();
            if (srcTags.has(TAG_NODE_MODULE_NS)) restTags.add(TAG_NODE_MODULE_NS);
            if (srcTags.has(TAG_PROCESS_OBJ)) restTags.add(TAG_PROCESS_OBJ);
            if (srcTags.has(TAG_RESTRICTED_NS)) restTags.add(TAG_RESTRICTED_NS);
            if (srcTags.has(TAG_SAFETY_CLIENT)) restTags.add(TAG_SAFETY_CLIENT);
            if (propagateTagsIntoPattern(prop.expression, restTags, computedKeyErrors, depth + 1)) changed = true;
          } else if (ts.isShorthandPropertyAssignment(prop)) {
            const propKey = prop.name.text;
            const propTags = tagsForPropertyOf(srcTags, propKey);
            if (prop.objectAssignmentInitializer) {
              for (const t of computeExprTags(prop.objectAssignmentInitializer)) propTags.add(t);
            }
            if (propagateTagsIntoPattern(prop.name, propTags, computedKeyErrors, depth + 1)) changed = true;
          } else if (ts.isPropertyAssignment(prop)) {
            const propKey = propertyNameText(prop.name, limitState);
            const propTags = new Set();
            if (isSensitiveContainer) {
              if (propKey === null) {
                if (srcTags.has(TAG_NODE_MODULE_NS) || srcTags.has(TAG_PROCESS_OBJ) || srcTags.has(TAG_RESTRICTED_NS) || srcTags.has(TAG_MODULE_INSTANCE)) {
                  computedKeyErrors.add(`${file}: computed non-literal destructuring key on restricted/module-loading object fails closed`);
                }
              } else {
                for (const t of tagsForPropertyOf(srcTags, propKey)) propTags.add(t);
              }
            }
            const init = unwrap(prop.initializer);
            if (init && ts.isBinaryExpression(init) && init.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              // F3-ADV-02: Assignment destructuring default `({ x: a = require } = {})`
              for (const t of computeExprTags(init.right)) propTags.add(t);
              if (propagateTagsIntoPattern(init.left, propTags, computedKeyErrors, depth + 1)) changed = true;
            } else if (init) {
              if (propagateTagsIntoPattern(init, propTags, computedKeyErrors, depth + 1)) changed = true;
            }
          }
        }
        return changed;
      }

      if (ts.isArrayLiteralExpression(target)) {
        for (const el of target.elements) {
          if (ts.isOmittedExpression(el)) continue;
          const unwrappedEl = ts.isSpreadElement(el) ? unwrap(el.expression) : unwrap(el);
          const elTags = new Set();
          if (srcTags.has(TAG_SAFETY_CLIENT)) elTags.add(TAG_SAFETY_CLIENT);
          if (unwrappedEl && ts.isBinaryExpression(unwrappedEl) && unwrappedEl.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            for (const t of computeExprTags(unwrappedEl.right)) elTags.add(t);
            if (propagateTagsIntoPattern(unwrappedEl.left, elTags, computedKeyErrors, depth + 1)) changed = true;
          } else if (unwrappedEl) {
            if (propagateTagsIntoPattern(unwrappedEl, elTags, computedKeyErrors, depth + 1)) changed = true;
          }
        }
        return changed;
      }

      return changed;
    };

    const computedDestructuringErrors = new Set();
    let aliasChanged = true;
    let aliasIterations = 0;
    while (aliasChanged && aliasIterations < MAX_ALIAS_ITERATIONS) {
      aliasChanged = false;
      aliasIterations += 1;

      // ECMA-262 §10.2.11 Step 27.f.i.1: Propagate tags along explicit `param_copy` edges ONLY
      // (edges exist strictly when `hasParameterExpressions === true`, `n ∈ parameterBindings`,
      // and `n ∉ functionNames`).
      for (const edge of scopeTree.paramCopyEdges) {
        const fromTags = tagsByBindingId.get(edge.fromId);
        if (fromTags && fromTags.size > 0) {
          if (addTagsToBindingId(edge.toId, fromTags)) aliasChanged = true;
        }
      }

      walkAst(sf, (node) => {
        if (ts.isVariableDeclaration(node) && node.initializer) {
          const rhsTags = computeExprTags(node.initializer);
          if (propagateTagsIntoPattern(node.name, rhsTags, computedDestructuringErrors, 0)) {
            aliasChanged = true;
          }
        }

        // F3-ADV-01: Formal parameter defaults & nested parameter destructuring defaults
        if (ts.isParameter(node)) {
          const defaultTags = node.initializer ? computeExprTags(node.initializer) : new Set();
          if (propagateTagsIntoPattern(node.name, defaultTags, computedDestructuringErrors, 0)) {
            aliasChanged = true;
          }
        }

        // F3-ADV-01 & F3-ADV-02: All assignment operators (`=`, `??=`, `||=`, `&&=`)
        if (ts.isBinaryExpression(node) && isAssignmentOperatorKind(node.operatorToken.kind)) {
          const lhs = unwrap(node.left);
          const rhsTags = computeExprTags(node.right);
          if (lhs && (ts.isIdentifier(lhs) || ts.isObjectLiteralExpression(lhs) || ts.isArrayLiteralExpression(lhs))) {
            if (propagateTagsIntoPattern(lhs, rhsTags, computedDestructuringErrors, 0)) {
              aliasChanged = true;
            }
          }
        }

        // F3-ADV-01: Propagate thrown loader tags from tryBlock into catchClause binding
        if (ts.isTryStatement(node) && node.catchClause?.variableDeclaration) {
          const thrownTags = new Set();
          const collectThrows = (n) => {
            if (!n) return;
            if (isFunctionLikeNode(n)) return;
            if (ts.isThrowStatement(n) && n.expression) {
              for (const t of computeExprTags(n.expression)) thrownTags.add(t);
            }
            ts.forEachChild(n, collectThrows);
          };
          collectThrows(node.tryBlock);
          if (thrownTags.size > 0) {
            if (propagateTagsIntoPattern(node.catchClause.variableDeclaration.name, thrownTags, computedDestructuringErrors, 0)) {
              aliasChanged = true;
            }
          }
        }

        // Propagate `import('node:module').then((mod) => ...)` and destructured `.then(({ createRequire: cr }) => ...)`
        if (ts.isCallExpression(node) && node.arguments.length >= 1) {
          const callMember = memberAccessKey(node.expression, limitState);
          if (callMember && callMember.key === 'then' && isNodeModuleExpr(callMember.recv)) {
            const cb = unwrap(node.arguments[0]);
            if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) && cb.parameters.length >= 1) {
              const pTags = new Set([TAG_NODE_MODULE_NS]);
              if (propagateTagsIntoPattern(cb.parameters[0].name, pTags, computedDestructuringErrors, 0)) {
                aliasChanged = true;
              }
            }
          }
        }
      });
    }
    if (aliasChanged) {
      failures.push(`${file}: alias propagation exceeded bounded iteration limit (${MAX_ALIAS_ITERATIONS}) and failed closed`);
    }
    for (const err of computedDestructuringErrors) failures.push(err);

    // Pass 3: Whole-file lexical-scope-aware strict confinement guard for `src/server/safetyService.ts` (F3-R2 & F3-ADV-04).
    if (file === 'src/server/safetyService.ts') {
      const topAssessFns = [];
      let nestedAssessFnFound = false;
      walkAst(sf, (n) => {
        if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) && n.name?.text === 'assessSafetyMessage' && n.body) {
          if (n.parent === sf && ts.isFunctionDeclaration(n)) {
            topAssessFns.push(n);
          } else {
            nestedAssessFnFound = true;
          }
        }
      });
      if (nestedAssessFnFound) {
        failures.push(`${file}: nested function named assessSafetyMessage() is forbidden in safetyService.ts`);
      }
      if (topAssessFns.length > 1) {
        failures.push(`${file}: duplicate top-level assessSafetyMessage() declarations are forbidden in safetyService.ts`);
      }
      const assessSafetyFn = topAssessFns.length === 1 ? topAssessFns[0] : null;

      walkAst(sf, (node) => {
        if (!ts.isIdentifier(node) || isTypeOnlyPosition(node)) return;
        const parent = node.parent;
        if (parent && ts.isPropertyAssignment(parent) && parent.name === node) return;
        if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) return;

        const { binding } = scopeTree.resolveBinding(node);
        const isFactoryRef = Boolean(
          (binding && (safetyFactoryBindingIds.has(binding.id) || tagsByBindingId.get(binding.id)?.has(TAG_MANDATORY_SAFETY)))
          || (!binding && node.text === 'createMandatorySafetyAI'),
        );
        const isClientRef = Boolean(
          binding && (safetyClientBindingIds.has(binding.id) || tagsByBindingId.get(binding.id)?.has(TAG_SAFETY_CLIENT)),
        );

        if (isFactoryRef) {
          if (parent && ts.isImportSpecifier(parent)) return;
          if (parent && ts.isExportSpecifier(parent)) {
            failures.push(`${file}: safetyService.ts must not re-export createMandatorySafetyAI ("${node.text}")`);
            return;
          }
          if (parent && ts.isCallExpression(parent) && parent.expression === node) {
            if (!isDirectInsideTargetFunction(parent, assessSafetyFn)) {
              failures.push(`${file}: safetyService.ts may only invoke createMandatorySafetyAI inside assessSafetyMessage ("${node.text}")`);
              return;
            }
            const { effectiveParent, effectiveChild } = walkUpTransparentWrappers(parent);
            const isSafeLocalInit = Boolean(
              effectiveParent
              && ts.isVariableDeclaration(effectiveParent)
              && effectiveParent.initializer === effectiveChild
              && ts.isIdentifier(effectiveParent.name)
              && !effectiveParent.parent?.parent?.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
              && isDirectInsideTargetFunction(effectiveParent, assessSafetyFn),
            );
            if (!isSafeLocalInit) {
              failures.push(`${file}: safetyService.ts must not export or expose createMandatorySafetyAI client instance ("${node.text}")`);
            }
            return;
          }
          failures.push(`${file}: safetyService.ts must not export or expose createMandatorySafetyAI (disallowed reference: "${node.text}")`);
        }

        if (isClientRef) {
          // Position A: LHS of its own non-exported local `const ai = createMandatorySafetyAI(...)` inside top-level assessSafetyMessage
          if (parent && ts.isVariableDeclaration(parent) && parent.name === node) {
            const stmt = parent.parent?.parent;
            const exported = Boolean(stmt?.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
            const initExpr = parent.initializer ? unwrap(parent.initializer) : null;
            const initIsDirectFactoryCall = Boolean(
              initExpr
              && ts.isCallExpression(initExpr)
              && ts.isIdentifier(initExpr.expression)
              && identHasTag(initExpr.expression, TAG_MANDATORY_SAFETY),
            );
            if (exported || !initIsDirectFactoryCall || !isDirectInsideTargetFunction(parent, assessSafetyFn)) {
              failures.push(`${file}: safetyService.ts must not export or expose createMandatorySafetyAI client instance ("${node.text}")`);
            }
            return;
          }
          // Position B / C: `ai.models.generateContent({ ... })` directly in assessSafetyMessage or in direct arg 1 callback to verified `./kiAufruf` beantworte BindingId
          if (
            parent
            && ts.isPropertyAccessExpression(parent)
            && parent.expression === node
            && parent.name.text === 'models'
            && parent.parent
            && ts.isPropertyAccessExpression(parent.parent)
            && parent.parent.expression === parent
            && parent.parent.name.text === 'generateContent'
            && parent.parent.parent
            && ts.isCallExpression(parent.parent.parent)
            && parent.parent.parent.expression === parent.parent
          ) {
            const genCall = parent.parent.parent;
            const { inside, enclosingFns } = enclosingFunctionsUpToTarget(genCall, assessSafetyFn);
            if (inside && enclosingFns.length === 0) {
              return;
            }
            if (inside && enclosingFns.length === 1) {
              const cbFn = enclosingFns[0];
              // F3-ADV-04: Reject forwarding opaque callback parameters directly as the generateContent payload
              const cbParamBindingIds = new Set();
              for (const p of cbFn.parameters) {
                const leaves = [];
                collectBindingLeafIdentifiers(p.name, leaves, limitState, 0);
                for (const leaf of leaves) {
                  const pb = scopeTree.declNodeToBinding.get(leaf);
                  if (pb) cbParamBindingIds.add(pb.id);
                }
              }
              const genArg0 = genCall.arguments.length >= 1 ? unwrap(genCall.arguments[0]) : null;
              const forwardsOpaqueCbParam = Boolean(
                !genArg0
                || !ts.isObjectLiteralExpression(genArg0)
                || (ts.isIdentifier(genArg0) && cbParamBindingIds.has(scopeTree.resolveBinding(genArg0).binding?.id)),
              );
              const { effectiveParent: cbParent, effectiveChild: cbChild } = walkUpTransparentWrappers(cbFn);
              const calleeIdent = cbParent && ts.isCallExpression(cbParent) ? unwrap(cbParent.expression) : null;
              const calleeResolved = calleeIdent && ts.isIdentifier(calleeIdent) ? scopeTree.resolveBinding(calleeIdent) : { binding: null };
              const isDirectVerifiedBeantworteArg = Boolean(
                cbParent
                && ts.isCallExpression(cbParent)
                && cbParent.arguments.length >= 2
                && cbParent.arguments[1] === cbChild
                && calleeResolved.binding
                && safetyBeantworteBindingIds.has(calleeResolved.binding.id)
                && isDirectInsideTargetFunction(cbParent, assessSafetyFn),
              );
              if (isDirectVerifiedBeantworteArg && !forwardsOpaqueCbParam) {
                const beantworteCheck = getBeantworteCheck();
                if (beantworteCheck.ok) {
                  return;
                }
                failures.push(
                  `${file}: safetyService.ts cannot permit createMandatorySafetyAI client callback via unverified beantworte helper (${beantworteCheck.reason})`,
                );
                return;
              }
            }
          }
          failures.push(`${file}: safetyService.ts must not export or expose createMandatorySafetyAI client instance ("${node.text}")`);
        }
      });
    }

    // Pass 4: Full AST audit for destructuring, assignment destructuring (incl. defaults),
    // parameter defaults, throw statements, calls, indirect loaders, constructors,
    // bracket access, dynamic import/require/createRequire/getBuiltinModule/Module._load,
    // escaping loader refs, and skipConsent.
    const checkIndirectApplyArgs = (argsNode, kindLabel) => {
      const target = unwrap(argsNode);
      if (target && ts.isArrayLiteralExpression(target) && target.elements.length >= 1 && !ts.isSpreadElement(target.elements[0])) {
        checkRestrictedModuleSpecifier(evalStaticString(target.elements[0], limitState), kindLabel);
      } else {
        failures.push(`${file}: ${kindLabel} with non-literal argument list fails closed on AI provider boundary`);
      }
    };

    const isModuleLoaderIdentNode = (identNode) => {
      if (!identNode || !ts.isIdentifier(identNode)) return false;
      const tags = getIdentTags(identNode);
      for (const t of tags) {
        if (LOADER_ESCAPE_TAGS.has(t)) return true;
      }
      return false;
    };

    const isEscapingModuleLoaderExpr = (expr, depth = 0) => anyValueBranch(expr, (branch, nextDepth) => {
      if (ts.isIdentifier(branch) && isModuleLoaderIdentNode(branch)) return true;
      if (isNodeModuleExpr(branch, nextDepth)) return true;
      if (isCreateRequireCallee(branch, nextDepth)) return true;
      if (isCreateRequireFactoryCall(branch, nextDepth)) return true;
      if (isDirectRequireCallee(branch, nextDepth)) return true;
      if (isGetBuiltinModuleCallee(branch, nextDepth)) return true;
      return false;
    }, depth);

    const inspectAssignmentDestructuringTarget = (targetNode, depth = 0) => {
      if (depth > MAX_DESTRUCTURE_DEPTH) {
        limitState.destructureDepthExceeded = true;
        return;
      }
      const target = unwrap(targetNode);
      if (!target) return;
      if (ts.isObjectLiteralExpression(target)) {
        for (const prop of target.properties) {
          if (ts.isPropertyAssignment(prop)) {
            const propKey = propertyNameText(prop.name, limitState);
            const init = unwrap(prop.initializer);
            let localIdent = null;
            if (init && ts.isIdentifier(init)) {
              localIdent = init;
            } else if (init && ts.isBinaryExpression(init) && init.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              // F3-ADV-02: Inspect default-value RHS in assignment destructuring!
              if (isEscapingModuleLoaderExpr(init.right)) {
                failures.push(`${file}: escaping module-loading reference in assignment destructuring default fails closed on AI provider boundary`);
              }
              const lhs = unwrap(init.left);
              if (lhs && ts.isIdentifier(lhs)) localIdent = lhs;
              else inspectAssignmentDestructuringTarget(lhs, depth + 1);
            } else if (init && (ts.isObjectLiteralExpression(init) || ts.isArrayLiteralExpression(init))) {
              inspectAssignmentDestructuringTarget(init, depth + 1);
            }
            checkDestructuredRestrictedProp(propKey, localIdent, 'assignment-destructuring');
          } else if (ts.isShorthandPropertyAssignment(prop)) {
            if (prop.objectAssignmentInitializer && isEscapingModuleLoaderExpr(prop.objectAssignmentInitializer)) {
              failures.push(`${file}: escaping module-loading reference in assignment destructuring default fails closed on AI provider boundary`);
            }
            checkDestructuredRestrictedProp(prop.name.text, prop.name, 'assignment-destructuring');
          }
        }
      } else if (ts.isArrayLiteralExpression(target)) {
        for (const el of target.elements) {
          if (ts.isOmittedExpression(el)) continue;
          const unwrappedEl = ts.isSpreadElement(el) ? unwrap(el.expression) : unwrap(el);
          if (unwrappedEl && ts.isBinaryExpression(unwrappedEl) && unwrappedEl.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            if (isEscapingModuleLoaderExpr(unwrappedEl.right)) {
              failures.push(`${file}: escaping module-loading reference in assignment destructuring default fails closed on AI provider boundary`);
            }
            inspectAssignmentDestructuringTarget(unwrappedEl.left, depth + 1);
          } else if (unwrappedEl) {
            inspectAssignmentDestructuringTarget(unwrappedEl, depth + 1);
          }
        }
      }
    };

    walkAst(sf, (node) => {
      if (ts.isIdentifier(node) && /skipconsent/i.test(node.text)) {
        failures.push(`${file}: generic skipConsent identifier "${node.text}" is forbidden`);
      }

      if (ts.isPropertyAssignment(node)) {
        const propName = propertyNameText(node.name, limitState);
        if (propName && /skipconsent/i.test(propName)) {
          failures.push(`${file}: generic skipConsent property "${propName}" is forbidden`);
        }
        // F3-R1 + F3-FP1 + F3-ADV-02: Reject escaping module-loading values in object literals,
        // while distinguishing pure LHS assignment destructuring targets like `({ createRequire: cr } = mod)`
        // and explicitly catching default-value RHS in `({ x: a = require } = {})`.
        const init = unwrap(node.initializer);
        const isAssignDefaultInDestructure = Boolean(
          init
          && ts.isBinaryExpression(init)
          && init.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && isAssignmentDestructuringTarget(init.left),
        );
        if (isAssignDefaultInDestructure) {
          if (isEscapingModuleLoaderExpr(init.right)) {
            failures.push(`${file}: escaping module-loading reference in assignment destructuring default fails closed on AI provider boundary`);
          }
        } else if (!isAssignmentDestructuringTarget(node.initializer) && isEscapingModuleLoaderExpr(node.initializer)) {
          failures.push(`${file}: escaping module-loading reference in object literal fails closed on AI provider boundary`);
        }
      }

      if (ts.isShorthandPropertyAssignment(node)) {
        if (!isAssignmentDestructuringTarget(node.name) && isModuleLoaderIdentNode(node.name)) {
          failures.push(`${file}: escaping module-loading reference "${node.name.text}" fails closed on AI provider boundary`);
        }
      }

      if (ts.isArrayLiteralExpression(node) && !isAssignmentDestructuringTarget(node)) {
        for (const el of node.elements) {
          if (ts.isOmittedExpression(el)) continue;
          const checkExpr = ts.isSpreadElement(el) ? el.expression : el;
          if (isEscapingModuleLoaderExpr(checkExpr)) {
            failures.push(`${file}: escaping module-loading reference in array literal fails closed on AI provider boundary`);
          }
        }
      }

      // F3-ADV-01: Reject escaping module-loader references in parameter defaults,
      // destructuring binding defaults, and throw statements.
      if (ts.isParameter(node) && node.initializer && isEscapingModuleLoaderExpr(node.initializer)) {
        failures.push(`${file}: escaping module-loading reference in parameter default fails closed on AI provider boundary`);
      }

      if (ts.isBindingElement(node)) {
        const propKey = node.propertyName
          ? propertyNameText(node.propertyName, limitState)
          : (ts.isIdentifier(node.name) ? node.name.text : null);
        checkDestructuredRestrictedProp(propKey, ts.isIdentifier(node.name) ? node.name : null, 'destructuring');
        if (node.initializer && isEscapingModuleLoaderExpr(node.initializer)) {
          failures.push(`${file}: escaping module-loading reference in destructuring default fails closed on AI provider boundary`);
        }
      }

      if (ts.isThrowStatement(node) && node.expression && isEscapingModuleLoaderExpr(node.expression)) {
        failures.push(`${file}: escaping module-loading reference in throw statement fails closed on AI provider boundary`);
      }

      if (ts.isReturnStatement(node) && node.expression && isEscapingModuleLoaderExpr(node.expression)) {
        failures.push(`${file}: escaping module-loading reference in return statement fails closed on AI provider boundary`);
      }

      if (ts.isArrowFunction(node) && !ts.isBlock(node.body) && isEscapingModuleLoaderExpr(node.body)) {
        failures.push(`${file}: escaping module-loading reference in arrow function fails closed on AI provider boundary`);
      }

      if (ts.isExportAssignment(node) && isEscapingModuleLoaderExpr(node.expression)) {
        failures.push(`${file}: exporting module-loading reference fails closed on AI provider boundary`);
      }

      if (ts.isExportSpecifier(node) && !node.isTypeOnly) {
        const exportedLocalNode = node.propertyName ?? node.name;
        if (isModuleLoaderIdentNode(exportedLocalNode)) {
          failures.push(`${file}: re-exporting module-loading reference "${exportedLocalNode.text}" fails closed on AI provider boundary`);
        }
      }

      if (ts.isVariableStatement(node) && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        for (const decl of node.declarationList.declarations) {
          if (decl.initializer && isEscapingModuleLoaderExpr(decl.initializer)) {
            failures.push(`${file}: exporting module-loading reference fails closed on AI provider boundary`);
          }
        }
      }

      if (ts.isPropertyDeclaration(node) && node.initializer && isEscapingModuleLoaderExpr(node.initializer)) {
        failures.push(`${file}: escaping module-loading reference in class field fails closed on AI provider boundary`);
      }

      // Assignment-expression destructuring & escaping property assignments (incl. ??=, ||=, &&=)
      if (ts.isBinaryExpression(node) && isAssignmentOperatorKind(node.operatorToken.kind)) {
        const lhs = unwrap(node.left);
        if (node.operatorToken.kind === ts.SyntaxKind.EqualsToken && lhs && (ts.isObjectLiteralExpression(lhs) || ts.isArrayLiteralExpression(lhs))) {
          inspectAssignmentDestructuringTarget(lhs, 0);
        } else if (
          lhs
          && (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs))
          && isEscapingModuleLoaderExpr(node.right)
        ) {
          failures.push(`${file}: escaping module-loading reference in property assignment fails closed on AI provider boundary`);
        }
      }

      // Reject passing escaping module-loading references as CallExpression/NewExpression arguments
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const args = node.arguments ?? [];
        const isReflectApply = ts.isCallExpression(node) && isReflectApplyCall(node);
        for (let i = 0; i < args.length; i += 1) {
          if (isReflectApply && i === 0) continue;
          const argExpr = ts.isSpreadElement(args[i]) ? args[i].expression : args[i];
          if (isEscapingModuleLoaderExpr(argExpr)) {
            failures.push(`${file}: escaping module-loading reference in call argument fails closed on AI provider boundary`);
          }
        }
      }

      if (ts.isNewExpression(node)) {
        const expr = unwrap(node.expression);
        if (expr && ts.isIdentifier(expr) && identHasTag(expr, TAG_GOOGLE_GENAI) && !googleGenAiAllowed) {
          failures.push(`${file}: direct GoogleGenAI construction (${expr.text}) must stay behind src/server/aiBudget.ts`);
        }
        if (expr && ts.isPropertyAccessExpression(expr) && expr.name.text === 'GoogleGenAI' && !googleGenAiAllowed) {
          failures.push(`${file}: direct GoogleGenAI construction via property access must stay behind src/server/aiBudget.ts`);
        }
      }

      if (ts.isCallExpression(node)) {
        const exprBranches = collectValueBranches(node.expression);

        if (isReflectApplyCall(node)) {
          const targetFn = node.arguments[0];
          if (isDirectRequireCallee(targetFn)) {
            if (node.arguments.length < 3) {
              failures.push(`${file}: Reflect.apply(require, ...) with missing argument list fails closed on AI provider boundary`);
            } else {
              checkIndirectApplyArgs(node.arguments[2], 'Reflect.apply(require, ...)');
            }
          } else if (isGetBuiltinModuleCallee(targetFn)) {
            const argsArr = node.arguments.length >= 3 ? unwrap(node.arguments[2]) : null;
            if (!argsArr || !ts.isArrayLiteralExpression(argsArr) || argsArr.elements.length < 1 || evalStaticString(argsArr.elements[0], limitState) === null) {
              failures.push(`${file}: Reflect.apply(getBuiltinModule, ...) with non-literal specifier fails closed on AI provider boundary`);
            }
          }
        }

        for (const branch of exprBranches) {
          const callMember = memberAccessKey(branch, limitState);

          if (callMember && isDirectRequireCallee(callMember.recv)) {
            if (callMember.key === 'call') {
              if (node.arguments.length < 2) {
                failures.push(`${file}: indirect require.call() with missing specifier fails closed on AI provider boundary`);
              } else {
                checkRestrictedModuleSpecifier(evalStaticString(node.arguments[1], limitState), 'require.call()');
              }
            } else if (callMember.key === 'apply') {
              if (node.arguments.length < 2) {
                failures.push(`${file}: indirect require.apply() with missing argument list fails closed on AI provider boundary`);
              } else {
                checkIndirectApplyArgs(node.arguments[1], 'require.apply()');
              }
            } else if (callMember.key === 'bind') {
              if (node.arguments.length >= 2) {
                checkRestrictedModuleSpecifier(evalStaticString(node.arguments[1], limitState), 'require.bind()');
              }
            } else if (callMember.key === null) {
              failures.push(`${file}: computed bracket call on require/createRequire alias fails closed on AI provider boundary`);
            }
          }

          if (isGetBuiltinModuleCallee(branch)) {
            const mod = node.arguments.length >= 1 ? evalStaticString(node.arguments[0], limitState) : null;
            if (mod === null) {
              failures.push(`${file}: process.getBuiltinModule() with non-literal module specifier fails closed on AI provider boundary`);
            }
          } else if (callMember && isGetBuiltinModuleCallee(callMember.recv)) {
            if (callMember.key === 'call') {
              const mod = node.arguments.length >= 2 ? evalStaticString(node.arguments[1], limitState) : null;
              if (mod === null) {
                failures.push(`${file}: process.getBuiltinModule.call() with non-literal module specifier fails closed on AI provider boundary`);
              }
            } else if (callMember.key === 'apply') {
              const argsArr = node.arguments.length >= 2 ? unwrap(node.arguments[1]) : null;
              if (!argsArr || !ts.isArrayLiteralExpression(argsArr) || argsArr.elements.length < 1 || evalStaticString(argsArr.elements[0], limitState) === null) {
                failures.push(`${file}: process.getBuiltinModule.apply() with non-literal argument list fails closed on AI provider boundary`);
              }
            } else if (callMember.key === 'bind' && node.arguments.length >= 2) {
              if (evalStaticString(node.arguments[1], limitState) === null) {
                failures.push(`${file}: process.getBuiltinModule.bind() with non-literal module specifier fails closed on AI provider boundary`);
              }
            }
          }

          if (ts.isIdentifier(branch)) {
            if (identHasTag(branch, TAG_MANDATORY_SAFETY) && !mandatorySafetyAllowed) {
              failures.push(`${file}: createMandatorySafetyAI invocation (${branch.text}) is strictly restricted to src/server/safetyService.ts`);
            }
            if (identHasTag(branch, TAG_OPENAI_FALLBACK) && !openAiFallbackAllowed) {
              failures.push(`${file}: direct requestOpenAiFallback invocation (${branch.text}) must stay behind src/server/aiBudget.ts`);
            }
          }
          if (isDirectRequireCallee(branch)) {
            if (node.arguments.length >= 1) {
              const reqMod = evalStaticString(node.arguments[0], limitState);
              checkRestrictedModuleSpecifier(reqMod, requireLabelFor(branch));
            }
          }
          if (branch.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length >= 1) {
            const dynMod = evalStaticString(node.arguments[0], limitState);
            checkRestrictedModuleSpecifier(dynMod, 'dynamic import()');
          }
        }
      }

      if (ts.isPropertyAccessExpression(node)) {
        if (node.name.text === 'GoogleGenAI' && !googleGenAiAllowed) {
          failures.push(`${file}: property access ".GoogleGenAI" is forbidden outside src/server/aiBudget.ts`);
        }
        if (node.name.text === 'createMandatorySafetyAI' && !mandatorySafetyAllowed) {
          failures.push(`${file}: property access ".createMandatorySafetyAI" is strictly restricted to src/server/safetyService.ts`);
        }
        if (node.name.text === 'requestOpenAiFallback' && !openAiFallbackAllowed) {
          failures.push(`${file}: property access ".requestOpenAiFallback" must stay behind src/server/aiBudget.ts`);
        }
      }

      if (ts.isElementAccessExpression(node)) {
        const key = evalStaticString(node.argumentExpression, limitState);
        const recv = unwrap(node.expression);
        if (key !== null) {
          if (/skipconsent/i.test(key)) {
            failures.push(`${file}: bracket access ["${key}"] is forbidden`);
          }
          if (key === 'GoogleGenAI' && !googleGenAiAllowed) {
            failures.push(`${file}: bracket access ["GoogleGenAI"] is forbidden outside src/server/aiBudget.ts`);
          }
          if (key === 'createMandatorySafetyAI' && !mandatorySafetyAllowed) {
            failures.push(`${file}: bracket access ["createMandatorySafetyAI"] is strictly restricted to src/server/safetyService.ts`);
          }
          if (key === 'requestOpenAiFallback' && !openAiFallbackAllowed) {
            failures.push(`${file}: bracket access ["requestOpenAiFallback"] must stay behind src/server/aiBudget.ts`);
          }
        } else if (recv) {
          if (isRestrictedNsExpr(recv)) {
            const label = ts.isIdentifier(recv) ? recv.text : 'expression';
            failures.push(`${file}: computed bracket access on restricted AI module namespace "${label}" fails closed`);
          } else if (
            isNodeModuleExpr(recv)
            || isDirectRequireCallee(recv)
            || isCreateRequireCallee(recv)
            || isGetBuiltinModuleCallee(recv)
            || isModuleInstanceExpr(recv)
          ) {
            failures.push(`${file}: computed bracket access on module-loading API fails closed on AI provider boundary`);
          }
        }
      }
    });

    if (limitState.exprDepthExceeded) {
      failures.push(`${file}: expression analysis exceeded bounded depth limit (${MAX_EXPR_DEPTH}) and failed closed`);
    }
    if (limitState.valueBranchesExceeded) {
      failures.push(`${file}: value-branch analysis exceeded bounded branch limit (${MAX_VALUE_BRANCHES}) and failed closed`);
    }
    if (limitState.stringDepthExceeded) {
      failures.push(`${file}: static string evaluation exceeded bounded depth limit (${MAX_STRING_EVAL_DEPTH}) and failed closed`);
    }
    if (limitState.destructureDepthExceeded) {
      failures.push(`${file}: destructuring pattern analysis exceeded bounded depth limit (${MAX_DESTRUCTURE_DEPTH}) and failed closed`);
    }
    if (limitState.scopeDepthExceeded) {
      failures.push(`${file}: lexical scope analysis exceeded bounded depth limit (${MAX_SCOPE_DEPTH}) and failed closed`);
    }
    if (limitState.paramBindingsExceeded) {
      failures.push(`${file}: formal parameter binding count exceeded bounded limit (${MAX_PARAM_BINDINGS}) and failed closed`);
    }
  }

  return [...new Set(failures)];
}

export function collectAiProviderAuditFiles(root = process.cwd()) {
  const requiredRoots = ['src', 'server.ts'];
  const optionalRoots = ['functions'];
  const filesMap = {};
  const collectionErrors = [];

  function walk(target) {
    const absolute = path.join(root, target);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch (err) {
      collectionErrors.push(`${target.replaceAll('\\', '/')}: unable to stat audit path (${err instanceof Error ? err.message : String(err)}) (fail-closed)`);
      return;
    }
    if (stat.isFile()) {
      if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(absolute)) {
        const rel = path.relative(root, absolute).replaceAll('\\', '/');
        try {
          filesMap[rel] = fs.readFileSync(absolute, 'utf8');
        } catch (err) {
          collectionErrors.push(`${rel}: unable to read source file (${err instanceof Error ? err.message : String(err)}) (fail-closed)`);
        }
      }
      return;
    }
    let entries;
    try {
      entries = fs.readdirSync(absolute);
    } catch (err) {
      collectionErrors.push(`${target.replaceAll('\\', '/')}: unable to read directory (${err instanceof Error ? err.message : String(err)}) (fail-closed)`);
      return;
    }
    for (const entry of entries) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'lib') continue;
      walk(path.join(target, entry));
    }
  }

  for (const target of requiredRoots) {
    const absolute = path.join(root, target);
    if (!fs.existsSync(absolute)) {
      collectionErrors.push(`${target}: required audit source path is missing (fail-closed)`);
      continue;
    }
    walk(target);
  }
  for (const target of optionalRoots) {
    if (fs.existsSync(path.join(root, target))) walk(target);
  }
  const existingLegacyFiles = RETIRED_LEGACY_MODULES.filter((f) => fs.existsSync(path.join(root, f)));
  return { filesMap, existingLegacyFiles, collectionErrors };
}

export function runAiProviderBoundaryAudit(root = process.cwd()) {
  const { filesMap, existingLegacyFiles, collectionErrors } = collectAiProviderAuditFiles(root);
  const failures = inspectAiProviderBoundary(filesMap, {
    existingLegacyFiles,
    requireCoreFiles: true,
    collectionErrors,
  });
  return { filesCount: Object.keys(filesMap).length, failures };
}

function runCli() {
  const { filesCount, failures } = runAiProviderBoundaryAudit(process.cwd());
  if (failures.length) {
    logError(`AI provider boundary (AST): FAIL\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  logInfo(`AI provider boundary (AST): PASS (${filesCount} files inspected)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
