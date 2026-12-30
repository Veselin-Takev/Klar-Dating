/**
 * Static Security Gate: Firestore `audit_logs` Isolation & Immutability Boundary
 *
 * Enforced security invariants:
 * - Parses `firestore.rules` with a deterministic lexer and recursive-descent parser
 *   (handling `//` and `/* ... *\/` comments, escaped strings, balanced braces, nested
 *   `match` path composition, and `rules_version` '1'/'2' recursive-wildcard semantics).
 * - Requires an explicit `match /audit_logs/{entryId}` block denying all client read
 *   (`get`, `list`) and write (`create`, `update`, `delete`) operations with literal
 *   `if false;` (allowing redundant balanced outer parentheses such as `(false)`).
 * - Rejects duplicate `audit_logs` matches, overlapping/specific/nested/collection-group
 *   matches, OR-combined permissive `allow` statements, and root-level permissive allows
 *   under `/databases/{database}/documents` (repository static-gate contract).
 * - Enforces a strict complete-path allowlist on `request.auth.token`
 *   (`firebase.sign_in_provider`, `email_verified`) and rejects bare/aliased/bracket/CEL
 *   map introspection (`get`, `keys`, `values`, `size`, `diff`) on `request`,
 *   `request.auth`, and `request.auth.token`.
 * - Inspects server and Cloud Functions TypeScript sources (`server.ts`, `src/server/**`,
 *   `functions/src/**`) via the TypeScript Compiler API AST:
 *   - `src/server/platform/auditLog.ts`: sole authorized append-only writer
 *     (`auditEventSchema.strict()` with `actorPseudonym`, no `userId`, symbol-resolved
 *     `const payload = auditEventSchema.parse(...)` -> single `ref.create(payload)`
 *     without reassignment, shadowing, payload mutation, or extra `.create(...)` calls,
 *     forbidding `set`/`update`/`delete`/`add`/`batch`/`runTransaction`/`recursiveDelete`/
 *     `bulkWriter`).
 *   - `src/server/routes/auditLogs.ts`: sole authorized read-only query route.
 *   - `src/server/trustAndSafety.ts`: sole explicitly modeled Art. 17 legacy-only erasure
 *     exception — allows ONLY `loescheAbfrage(db.collection('audit_logs').where('userId', '==', <uidParam>))`
 *     inside `purgeAccountData` (rejects unbounded deletion, `actorPseudonym` queries,
 *     updates, aliasing, or extra `audit_logs` references).
 *   - All other server/Functions TS modules: zero direct `audit_logs` collection/document
 *     references permitted (including aliases, batches, document paths, and static string
 *     concatenations such as `'audit' + '_logs'`).
 * - Preserves consent-audit pseudonymization checks (`subjectPseudonym`, never raw `userId`).
 *
 * Supported vs unsupported constructs (fail-closed):
 * - Supports standard `service cloud.firestore`, `rules_version` `'1'`/`'2'`, literal
 *   hyphenated/dotted path segments, emulator-validated `/databases/(default)/documents`,
 *   and standard `request.auth == null` / `request.auth.uid` expressions.
 * - Intentionally fails closed on malformed Rules or TypeScript syntax, unbalanced
 *   delimiters, missing `;`, non-allowlisted `request.auth.token` paths, aliasing of
 *   `request`/`request.auth` or `audit_logs` collection references, non-literal false
 *   expressions (`!true`, `false || false`), and non-default parenthesized path segments.
 *
 * Limitations & maintenance:
 * - This gate is a narrow structural/AST contract, NOT a full CEL evaluator,
 *   whole-program formal verifier, or complete interprocedural taint analyzer (for
 *   example, collection names assembled purely at runtime from environment/DB values or
 *   mutations inside external npm packages are outside static AST inspection).
 * - Any intentional refactor of Firestore Rules, allowlisted claims, or the Art. 17
 *   legacy erasure path must update this contract and `check-audit-log-immutability.test.mjs`
 *   together.
 */
import { error as logError, log } from 'node:console';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const ALLOWED_AUTH_TOKEN_PATHS = [
  ['firebase', 'sign_in_provider'],
  ['email_verified'],
];

const FORBIDDEN_RULE_HELPERS = new Set([
  'isPrivilegedClaim',
  'hasRole',
  'hasAnyRole',
]);

const VALID_ALLOW_OPS = new Set([
  'read',
  'get',
  'list',
  'write',
  'create',
  'update',
  'delete',
]);

const EXPANDED_OPS = {
  read: ['get', 'list'],
  get: ['get'],
  list: ['list'],
  write: ['create', 'update', 'delete'],
  create: ['create'],
  update: ['update'],
  delete: ['delete'],
};

const REQUIRED_DENIED_OPS = ['get', 'list', 'create', 'update', 'delete'];

const SINGLE_CHAR_PUNCT = new Set([
  '{', '}', '(', ')', '[', ']', ';', ':', ',', '/', '.', '=', '!', '<', '>', '?', '+', '-', '*', '%',
]);

export class FirestoreRulesParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FirestoreRulesParseError';
  }
}

export function tokenizeFirestoreRules(source) {
  if (typeof source !== 'string') {
    throw new FirestoreRulesParseError('Firestore rules source must be a string');
  }
  const tokens = [];
  let i = 0;
  let line = 1;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\n') line += 1;
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new FirestoreRulesParseError(`Unterminated block comment starting at line ${startLine}`);
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      i += 1;
      let value = '';
      let closed = false;
      while (i < source.length) {
        const current = source[i];
        if (current === '\n') {
          throw new FirestoreRulesParseError(`Unterminated string literal at line ${startLine}`);
        }
        if (current === '\\') {
          if (i + 1 >= source.length) {
            throw new FirestoreRulesParseError(`Unterminated escape sequence in string at line ${startLine}`);
          }
          const escaped = source[i + 1];
          if (escaped === 'n') value += '\n';
          else if (escaped === 'r') value += '\r';
          else if (escaped === 't') value += '\t';
          else value += escaped;
          i += 2;
          continue;
        }
        if (current === quote) {
          i += 1;
          closed = true;
          break;
        }
        value += current;
        i += 1;
      }
      if (!closed) {
        throw new FirestoreRulesParseError(`Unterminated string literal starting at line ${startLine}`);
      }
      tokens.push({ type: 'string', value, line: startLine });
      continue;
    }

    const two = ch + (next ?? '');
    if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||' || two === '**') {
      tokens.push({ type: 'punct', value: two, line });
      i += 2;
      continue;
    }

    if (SINGLE_CHAR_PUNCT.has(ch)) {
      tokens.push({ type: 'punct', value: ch, line });
      i += 1;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let num = ch;
      i += 1;
      while (i < source.length && /[0-9]/.test(source[i])) {
        num += source[i];
        i += 1;
      }
      if (source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
        num += '.';
        i += 1;
        while (i < source.length && /[0-9]/.test(source[i])) {
          num += source[i];
          i += 1;
        }
      }
      tokens.push({ type: 'number', value: num, line });
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let ident = ch;
      i += 1;
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) {
        ident += source[i];
        i += 1;
      }
      tokens.push({ type: 'ident', value: ident, line });
      continue;
    }

    throw new FirestoreRulesParseError(`Unexpected character "${ch}" at line ${line}`);
  }

  return tokens;
}

function parseMatchPath(tokens, startIndex, parentSegments = []) {
  let cursor = startIndex;
  const segments = [];
  const startLine = tokens[cursor]?.line ?? 0;

  if (!tokens[cursor] || tokens[cursor].value !== '/') {
    throw new FirestoreRulesParseError(`Expected "/" to begin match path at line ${startLine}`);
  }

  while (cursor < tokens.length && tokens[cursor].value !== '{') {
    if (tokens[cursor].value !== '/') {
      throw new FirestoreRulesParseError(
        `Unexpected token "${tokens[cursor].value}" in match path at line ${tokens[cursor].line}`,
      );
    }
    cursor += 1;
    const segTok = tokens[cursor];
    if (!segTok) {
      throw new FirestoreRulesParseError(`Unexpected end of input inside match path at line ${startLine}`);
    }

    const prevSeg = segments.length > 0 ? segments[segments.length - 1] : parentSegments[parentSegments.length - 1];
    const isDatabaseSlot = prevSeg?.kind === 'literal' && prevSeg.value === 'databases';

    if (segTok.value === '{') {
      cursor += 1;
      const nameTok = tokens[cursor];
      if (!nameTok || nameTok.type !== 'ident') {
        throw new FirestoreRulesParseError(
          `Expected wildcard identifier inside match path segment at line ${segTok.line}`,
        );
      }
      cursor += 1;
      if (tokens[cursor]?.value === '=') {
        cursor += 1;
        if (tokens[cursor]?.value !== '**') {
          throw new FirestoreRulesParseError(
            `Unsupported wildcard syntax in match path at line ${tokens[cursor]?.line ?? segTok.line}`,
          );
        }
        cursor += 1;
        if (tokens[cursor]?.value !== '}') {
          throw new FirestoreRulesParseError(
            `Expected "}" closing recursive wildcard at line ${tokens[cursor]?.line ?? segTok.line}`,
          );
        }
        cursor += 1;
        segments.push({ kind: 'recursive', name: nameTok.value });
      } else if (tokens[cursor]?.value === '}') {
        cursor += 1;
        segments.push({ kind: 'single', name: nameTok.value });
      } else {
        throw new FirestoreRulesParseError(
          `Malformed wildcard segment in match path at line ${tokens[cursor]?.line ?? segTok.line}`,
        );
      }
    } else if (
      segTok.value === '('
      && isDatabaseSlot
      && tokens[cursor + 1]?.type === 'ident' && tokens[cursor + 1].value === 'default'
      && tokens[cursor + 2]?.value === ')'
    ) {
      // Validated against local Firestore Emulator Rules compiler (HTTP 200): literal (default) database segment.
      segments.push({ kind: 'literal', value: '(default)' });
      cursor += 3;
    } else if (segTok.type === 'ident' || segTok.type === 'number') {
      let literal = segTok.value;
      cursor += 1;
      while (cursor < tokens.length && (tokens[cursor].value === '-' || tokens[cursor].value === '.')) {
        const sep = tokens[cursor].value;
        const part = tokens[cursor + 1];
        if (!part || (part.type !== 'ident' && part.type !== 'number')) {
          throw new FirestoreRulesParseError(`Malformed literal path segment at line ${segTok.line}`);
        }
        literal += sep + part.value;
        cursor += 2;
      }
      segments.push({ kind: 'literal', value: literal });
    } else {
      throw new FirestoreRulesParseError(
        `Unsupported path segment token "${segTok.value}" at line ${segTok.line}`,
      );
    }
  }

  if (segments.length === 0) {
    throw new FirestoreRulesParseError(`Empty match path at line ${startLine}`);
  }
  if (!tokens[cursor] || tokens[cursor].value !== '{') {
    throw new FirestoreRulesParseError(`Expected "{" after match path at line ${startLine}`);
  }

  return { segments, nextIndex: cursor };
}

function skipBalancedBlock(tokens, openBraceIndex) {
  if (tokens[openBraceIndex]?.value !== '{') {
    throw new FirestoreRulesParseError(
      `Expected "{" at line ${tokens[openBraceIndex]?.line ?? 0}`,
    );
  }
  let depth = 0;
  for (let i = openBraceIndex; i < tokens.length; i += 1) {
    if (tokens[i].value === '{') depth += 1;
    else if (tokens[i].value === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new FirestoreRulesParseError(
    `Unbalanced "{" starting at line ${tokens[openBraceIndex].line}`,
  );
}

function unwrapBalancedOuterParens(conditionTokens) {
  let start = 0;
  let end = conditionTokens.length - 1;
  while (start < end && conditionTokens[start].value === '(' && conditionTokens[end].value === ')') {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = start; i <= end; i += 1) {
      if (conditionTokens[i].value === '(') depth += 1;
      else if (conditionTokens[i].value === ')') {
        depth -= 1;
        if (depth === 0 && i < end) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    start += 1;
    end -= 1;
  }
  return conditionTokens.slice(start, end + 1);
}

function parseAllowStatement(tokens, startIndex) {
  const startLine = tokens[startIndex].line;
  let cursor = startIndex + 1;
  const rawOps = [];

  while (cursor < tokens.length) {
    const tok = tokens[cursor];
    if (tok.type !== 'ident' || !VALID_ALLOW_OPS.has(tok.value)) {
      throw new FirestoreRulesParseError(
        `Invalid allow operation "${tok?.value ?? 'EOF'}" at line ${tok?.line ?? startLine}`,
      );
    }
    rawOps.push(tok.value);
    cursor += 1;
    if (tokens[cursor]?.value === ',') {
      cursor += 1;
      continue;
    }
    break;
  }

  if (rawOps.length === 0) {
    throw new FirestoreRulesParseError(`Empty allow statement at line ${startLine}`);
  }

  const expandedOps = new Set();
  for (const op of rawOps) {
    for (const expanded of EXPANDED_OPS[op]) expandedOps.add(expanded);
  }

  if (tokens[cursor]?.value === ';') {
    return {
      statement: {
        line: startLine,
        rawOps,
        expandedOps: [...expandedOps],
        conditionTokens: [{ type: 'ident', value: 'true', line: startLine }],
        isLiteralFalse: false,
      },
      nextIndex: cursor + 1,
    };
  }

  if (tokens[cursor]?.value !== ':') {
    throw new FirestoreRulesParseError(
      `Expected ":" or ";" after allow operations at line ${tokens[cursor]?.line ?? startLine}`,
    );
  }
  cursor += 1;

  if (tokens[cursor]?.type !== 'ident' || tokens[cursor].value !== 'if') {
    throw new FirestoreRulesParseError(
      `Expected "if" after "allow ... :" at line ${tokens[cursor]?.line ?? startLine}`,
    );
  }
  cursor += 1;

  const conditionTokens = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let terminated = false;

  while (cursor < tokens.length) {
    const tok = tokens[cursor];
    if (tok.value === '(') parenDepth += 1;
    else if (tok.value === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) throw new FirestoreRulesParseError(`Unbalanced ")" in allow condition at line ${tok.line}`);
    } else if (tok.value === '[') bracketDepth += 1;
    else if (tok.value === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) throw new FirestoreRulesParseError(`Unbalanced "]" in allow condition at line ${tok.line}`);
    } else if (tok.value === '{') braceDepth += 1;
    else if (tok.value === '}') {
      if (braceDepth === 0) {
        throw new FirestoreRulesParseError(`Missing ";" before "}" in allow statement starting at line ${startLine}`);
      }
      braceDepth -= 1;
    } else if (
      parenDepth === 0 && bracketDepth === 0 && braceDepth === 0
      && tok.type === 'ident' && (tok.value === 'allow' || tok.value === 'match' || tok.value === 'function')
      && conditionTokens.length > 0 && conditionTokens[conditionTokens.length - 1].value !== '.'
    ) {
      throw new FirestoreRulesParseError(`Missing ";" before "${tok.value}" in allow statement starting at line ${startLine}`);
    } else if (tok.value === ';' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      cursor += 1;
      terminated = true;
      break;
    }
    conditionTokens.push(tok);
    cursor += 1;
  }

  if (!terminated || parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0 || conditionTokens.length === 0) {
    throw new FirestoreRulesParseError(`Malformed or unterminated allow condition at line ${startLine}`);
  }

  const unwrappedCondition = unwrapBalancedOuterParens(conditionTokens);
  const isLiteralFalse = unwrappedCondition.length === 1
    && unwrappedCondition[0].type === 'ident'
    && unwrappedCondition[0].value === 'false';

  return {
    statement: {
      line: startLine,
      rawOps,
      expandedOps: [...expandedOps],
      conditionTokens,
      isLiteralFalse,
    },
    nextIndex: cursor,
  };
}

function parseFunctionDeclaration(tokens, startIndex, declaredFunctions) {
  const startLine = tokens[startIndex].line;
  const nameTok = tokens[startIndex + 1];
  if (!nameTok || nameTok.type !== 'ident') {
    throw new FirestoreRulesParseError(`Expected function name at line ${startLine}`);
  }
  declaredFunctions.push({ name: nameTok.value, line: startLine });
  let cursor = startIndex + 2;
  if (tokens[cursor]?.value !== '(') {
    throw new FirestoreRulesParseError(`Expected "(" after function ${nameTok.value} at line ${startLine}`);
  }
  let parenDepth = 0;
  while (cursor < tokens.length) {
    if (tokens[cursor].value === '(') parenDepth += 1;
    else if (tokens[cursor].value === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        cursor += 1;
        break;
      }
    }
    cursor += 1;
  }
  if (parenDepth !== 0 || tokens[cursor]?.value !== '{') {
    throw new FirestoreRulesParseError(`Malformed function declaration "${nameTok.value}" at line ${startLine}`);
  }
  return skipBalancedBlock(tokens, cursor);
}

function stripDatabasesDocumentsPrefix(fullSegments) {
  if (
    fullSegments.length >= 3
    && fullSegments[0].kind === 'literal' && fullSegments[0].value === 'databases'
    && (fullSegments[1].kind === 'single' || fullSegments[1].kind === 'literal')
    && fullSegments[2].kind === 'literal' && fullSegments[2].value === 'documents'
  ) {
    return { underDocumentsRoot: true, relativeSegments: fullSegments.slice(3) };
  }
  return { underDocumentsRoot: false, relativeSegments: fullSegments };
}

function formatSegments(segments) {
  return '/' + segments.map((seg) => {
    if (seg.kind === 'literal') return seg.value;
    if (seg.kind === 'single') return `{${seg.name}}`;
    return `{${seg.name}=**}`;
  }).join('/');
}

export function parseFirestoreRules(source) {
  const tokens = tokenizeFirestoreRules(source);
  let cursor = 0;
  let rulesVersion = '1';
  const declaredFunctions = [];
  const matchBlocks = [];

  if (tokens[cursor]?.type === 'ident' && tokens[cursor].value === 'rules_version') {
    const verLine = tokens[cursor].line;
    if (tokens[cursor + 1]?.value !== '=' || tokens[cursor + 2]?.type !== 'string' || tokens[cursor + 3]?.value !== ';') {
      throw new FirestoreRulesParseError(`Malformed rules_version declaration at line ${verLine}`);
    }
    rulesVersion = tokens[cursor + 2].value;
    if (rulesVersion !== '1' && rulesVersion !== '2') {
      throw new FirestoreRulesParseError(`Unsupported rules_version "${rulesVersion}" at line ${verLine}`);
    }
    cursor += 4;
  }

  let foundFirestoreService = false;

  function parseMatchBlock(startIndex, parentSegments) {
    const matchLine = tokens[startIndex].line;
    const { segments, nextIndex } = parseMatchPath(tokens, startIndex + 1, parentSegments);
    const fullSegments = [...parentSegments, ...segments];
    const { underDocumentsRoot, relativeSegments } = stripDatabasesDocumentsPrefix(fullSegments);
    const allows = [];
    let i = nextIndex + 1;

    while (i < tokens.length && tokens[i].value !== '}') {
      const tok = tokens[i];
      if (tok.type === 'ident' && tok.value === 'match') {
        i = parseMatchBlock(i, fullSegments);
      } else if (tok.type === 'ident' && tok.value === 'allow') {
        const parsed = parseAllowStatement(tokens, i);
        allows.push(parsed.statement);
        i = parsed.nextIndex;
      } else if (tok.type === 'ident' && tok.value === 'function') {
        i = parseFunctionDeclaration(tokens, i, declaredFunctions);
      } else {
        throw new FirestoreRulesParseError(
          `Unexpected token "${tok.value}" inside match block at line ${tok.line}`,
        );
      }
    }

    if (tokens[i]?.value !== '}') {
      throw new FirestoreRulesParseError(`Unclosed match block starting at line ${matchLine}`);
    }

    matchBlocks.push({
      line: matchLine,
      fullSegments,
      fullPath: formatSegments(fullSegments),
      underDocumentsRoot,
      relativeSegments,
      relativePath: relativeSegments.length > 0 ? formatSegments(relativeSegments) : '/',
      allows,
    });
    return i + 1;
  }

  while (cursor < tokens.length) {
    const tok = tokens[cursor];
    if (tok.type === 'ident' && tok.value === 'service') {
      const svcLine = tok.line;
      cursor += 1;
      let svcName = '';
      while (cursor < tokens.length && tokens[cursor].value !== '{') {
        if (tokens[cursor].type !== 'ident' && tokens[cursor].value !== '.') {
          throw new FirestoreRulesParseError(`Malformed service name at line ${svcLine}`);
        }
        svcName += tokens[cursor].value;
        cursor += 1;
      }
      if (tokens[cursor]?.value !== '{') {
        throw new FirestoreRulesParseError(`Expected "{" after service ${svcName} at line ${svcLine}`);
      }
      if (svcName === 'cloud.firestore') {
        foundFirestoreService = true;
        cursor += 1;
        while (cursor < tokens.length && tokens[cursor].value !== '}') {
          const inner = tokens[cursor];
          if (inner.type === 'ident' && inner.value === 'match') {
            cursor = parseMatchBlock(cursor, []);
          } else if (inner.type === 'ident' && inner.value === 'function') {
            cursor = parseFunctionDeclaration(tokens, cursor, declaredFunctions);
          } else {
            throw new FirestoreRulesParseError(
              `Unexpected token "${inner.value}" inside service cloud.firestore at line ${inner.line}`,
            );
          }
        }
        if (tokens[cursor]?.value !== '}') {
          throw new FirestoreRulesParseError(`Unclosed service cloud.firestore block starting at line ${svcLine}`);
        }
        cursor += 1;
      } else {
        cursor = skipBalancedBlock(tokens, cursor);
      }
    } else if (tok.type === 'ident' && tok.value === 'function') {
      cursor = parseFunctionDeclaration(tokens, cursor, declaredFunctions);
    } else {
      throw new FirestoreRulesParseError(`Unexpected top-level token "${tok.value}" at line ${tok.line}`);
    }
  }

  if (!foundFirestoreService) {
    throw new FirestoreRulesParseError('Missing service cloud.firestore block');
  }

  return { rulesVersion, tokens, declaredFunctions, matchBlocks };
}

function canMatchMinimumLength(segments, index, minRemaining, rulesVersion) {
  if (index >= segments.length) return minRemaining <= 0;
  const seg = segments[index];
  if (seg.kind === 'recursive') {
    const minConsume = rulesVersion === '2' ? 0 : 1;
    // Recursive wildcard can consume minConsume..infinity segments.
    const restOnly = canMatchMinimumLength(segments, index + 1, Math.max(0, minRemaining - minConsume), rulesVersion);
    if (restOnly) return true;
    return canMatchMinimumLength(segments, index + 1, 0, rulesVersion);
  }
  return canMatchMinimumLength(segments, index + 1, Math.max(0, minRemaining - 1), rulesVersion);
}

/**
 * Returns true if a relative match pattern beneath /databases/{database}/documents
 * can match any document in /audit_logs/{id}, any descendant /audit_logs/{id}/...,
 * or any collection-group pattern targeting audit_logs.
 */
export function canPatternOverlapAuditLogs(relativeSegments, rulesVersion) {
  if (!relativeSegments || relativeSegments.length === 0) return false;

  // Collection-group or nested-wildcard targeting audit_logs anywhere (e.g. /{path=**}/audit_logs/{id}).
  const hasRecursive = relativeSegments.some((s) => s.kind === 'recursive');
  const hasAuditLiteral = relativeSegments.some((s) => s.kind === 'literal' && s.value === 'audit_logs');
  if (hasRecursive && hasAuditLiteral) return true;

  function overlapsFrom(index, matchedAuditLogsPrefix) {
    if (index >= relativeSegments.length) return false;
    const seg = relativeSegments[index];

    if (!matchedAuditLogsPrefix) {
      if (seg.kind === 'literal') {
        if (seg.value !== 'audit_logs') return false;
        return canMatchMinimumLength(relativeSegments, index + 1, 1, rulesVersion);
      }
      if (seg.kind === 'single') {
        // Top-level single-segment wildcard `{col}` can bind to `audit_logs`.
        return canMatchMinimumLength(relativeSegments, index + 1, 1, rulesVersion);
      }
      if (seg.kind === 'recursive') {
        // In v2, `{x=**}` can consume 0 segments (deferring to next segment) OR consume `audit_logs` + more.
        if (rulesVersion === '2' && overlapsFrom(index + 1, false)) return true;
        // Consuming `audit_logs` (1+ segments) overlaps if remaining segments can match 0+ or 1+ segments.
        return canMatchMinimumLength(relativeSegments, index + 1, 0, rulesVersion);
      }
      return true; // Fail closed on unknown segment kind.
    }
    return canMatchMinimumLength(relativeSegments, index, 1, rulesVersion);
  }

  return overlapsFrom(0, false);
}

function isExactAuditLogsDocMatch(relativeSegments) {
  return relativeSegments.length === 2
    && relativeSegments[0].kind === 'literal'
    && relativeSegments[0].value === 'audit_logs'
    && relativeSegments[1].kind === 'single';
}

function isAllowedTokenPath(chain) {
  return ALLOWED_AUTH_TOKEN_PATHS.some(
    (allowed) => allowed.length === chain.length && allowed.every((part, idx) => part === chain[idx]),
  );
}

export function findPrivilegedJwtClaimViolations(tokens, declaredFunctions = []) {
  const violations = [];
  const allowedListText = ALLOWED_AUTH_TOKEN_PATHS.map((p) => `request.auth.token.${p.join('.')}`).join(', ');

  for (const fn of declaredFunctions) {
    if (FORBIDDEN_RULE_HELPERS.has(fn.name)) {
      violations.push(`firestore.rules:${fn.line}: forbidden JWT-RBAC helper function "${fn.name}"`);
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];

    if (tok.type === 'ident' && FORBIDDEN_RULE_HELPERS.has(tok.value)) {
      violations.push(`firestore.rules:${tok.line}: forbidden JWT-RBAC helper reference "${tok.value}"`);
      continue;
    }

    // Strict fail-closed inspection of every root `request` reference (not preceded by `.`).
    if (tok.type === 'ident' && tok.value === 'request' && tokens[i - 1]?.value !== '.') {
      const prevTok = tokens[i - 1];
      const nextTok = tokens[i + 1];

      // Reject bare aliasing/passing (`let r = request;`, `fn(request)`) and bracket access (`request['auth']`).
      if (nextTok?.value !== '.' || tokens[i + 2]?.type !== 'ident') {
        violations.push(
          `firestore.rules:${tok.line}: forbidden bare, aliased, or bracket access on "request" (fail-closed)`,
        );
        continue;
      }

      if (tokens[i + 2].value !== 'auth') continue;

      // Inspect `request.auth` (tokens i..i+2).
      const afterAuth = tokens[i + 3];

      // Case 1: `request.auth == null` / `request.auth != null` / `null == request.auth` / `null != request.auth`.
      const isAuthNullComparison = (
        (afterAuth?.value === '==' || afterAuth?.value === '!=')
        && tokens[i + 4]?.type === 'ident' && tokens[i + 4].value === 'null'
        && prevTok?.value !== 'in'
      ) || (
        (prevTok?.value === '==' || prevTok?.value === '!=')
        && tokens[i - 2]?.type === 'ident' && tokens[i - 2].value === 'null'
        && afterAuth?.value !== '.' && afterAuth?.value !== '[' && afterAuth?.value !== '('
      );
      if (isAuthNullComparison) continue;

      // Case 2: `request.auth.uid` (no chaining into token/map operations).
      if (afterAuth?.value === '.' && tokens[i + 4]?.type === 'ident' && tokens[i + 4].value === 'uid') {
        const afterUid = tokens[i + 5];
        if (afterUid?.value === '[' || afterUid?.value === '(') {
          violations.push(
            `firestore.rules:${tok.line}: unsupported indexing or call on "request.auth.uid" (fail-closed)`,
          );
        }
        continue;
      }

      // Case 3: `request.auth.token` — strict complete-path allowlist only.
      if (afterAuth?.value === '.' && tokens[i + 4]?.type === 'ident' && tokens[i + 4].value === 'token') {
        const isMembershipCheck = prevTok?.type === 'ident' && prevTok.value === 'in';
        if (isMembershipCheck) {
          violations.push(
            `firestore.rules:${tok.line}: forbidden membership check on "request.auth.token" (non-allowlisted JWT token access)`,
          );
        }

        const chain = [];
        let cursor = i + 5;
        while (tokens[cursor]?.value === '.' && tokens[cursor + 1]?.type === 'ident') {
          chain.push(tokens[cursor + 1].value);
          cursor += 2;
        }
        const terminator = tokens[cursor];

        if (chain.length === 0) {
          if (terminator?.value === '[') {
            violations.push(
              `firestore.rules:${terminator.line}: forbidden bracket/dynamic access on "request.auth.token[...]" (non-allowlisted JWT token access)`,
            );
          } else if (!isMembershipCheck) {
            violations.push(
              `firestore.rules:${tok.line}: forbidden bare/aliased/passed reference to "request.auth.token" (only exact paths ${allowedListText} are permitted)`,
            );
          }
          continue;
        }

        if (terminator?.value === '(' || terminator?.value === '[' || terminator?.value === '.') {
          violations.push(
            `firestore.rules:${terminator.line}: forbidden method/index/chained access "request.auth.token.${chain.join('.')}${terminator.value}" (non-allowlisted JWT token access)`,
          );
          continue;
        }

        if (!isAllowedTokenPath(chain)) {
          violations.push(
            `firestore.rules:${tok.line}: non-allowlisted JWT token path "request.auth.token.${chain.join('.')}" (only exact paths ${allowedListText} are permitted)`,
          );
        }
        continue;
      }

      // Any other access on `request.auth` (aliasing `let a = request.auth`, `fn(request.auth)`,
      // `request.auth['token']`, `request.auth.get(...)`, `'token' in request.auth`, etc.) fails closed.
      violations.push(
        `firestore.rules:${tok.line}: forbidden bare, aliased, or non-allowlisted access on "request.auth" (fail-closed)`,
      );
    }
  }

  return [...new Set(violations)];
}

export function inspectAuditLogsRuleBoundary(rulesSource) {
  const violations = [];
  let parsed;
  try {
    parsed = parseFirestoreRules(rulesSource);
  } catch (err) {
    violations.push(`firestore.rules parse failure (fail-closed): ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, violations, rulesVersion: null, auditMatchCount: 0 };
  }

  violations.push(...findPrivilegedJwtClaimViolations(parsed.tokens, parsed.declaredFunctions));

  for (const block of parsed.matchBlocks) {
    if (!block.underDocumentsRoot && block.allows.length > 0) {
      violations.push(`firestore.rules:${block.line}: unexpected allow statement outside /databases/{database}/documents (${block.fullPath})`);
    }
  }

  // Repository static-gate contract: root match /databases/{database}/documents must not declare
  // permissive allow statements directly at the documents root.
  const rootDocBlocks = parsed.matchBlocks.filter((b) => b.underDocumentsRoot && b.relativeSegments.length === 0);
  for (const rootBlock of rootDocBlocks) {
    for (const allowStmt of rootBlock.allows) {
      if (!allowStmt.isLiteralFalse) {
        violations.push(
          `firestore.rules:${allowStmt.line}: root match "${rootBlock.fullPath}" must not declare permissive allow ${allowStmt.rawOps.join(', ')} (repository static-gate contract)`,
        );
      }
    }
  }

  const docBlocks = parsed.matchBlocks.filter((b) => b.underDocumentsRoot && b.relativeSegments.length > 0);
  const exactAuditBlocks = docBlocks.filter((b) => isExactAuditLogsDocMatch(b.relativeSegments));
  const overlappingBlocks = docBlocks.filter((b) => canPatternOverlapAuditLogs(b.relativeSegments, parsed.rulesVersion));

  if (exactAuditBlocks.length === 0) {
    violations.push('firestore.rules: missing exact match /audit_logs/{entryId} block');
  } else if (exactAuditBlocks.length > 1) {
    violations.push(
      `firestore.rules: duplicate match /audit_logs/{...} blocks detected at lines ${exactAuditBlocks.map((b) => b.line).join(', ')}`,
    );
  }

  for (const block of overlappingBlocks) {
    const isExact = isExactAuditLogsDocMatch(block.relativeSegments);
    if (!isExact) {
      const nonFalseAllows = block.allows.filter((a) => !a.isLiteralFalse);
      if (nonFalseAllows.length > 0 || block.allows.length === 0) {
        violations.push(
          `firestore.rules:${block.line}: overlapping match "${block.relativePath}" can bypass or shadow audit_logs isolation`,
        );
      } else {
        // Even with allow ...: if false, nested subcollections or collection-group audit_logs blocks must not shadow audit_logs.
        const isNestedUnderAudit = block.relativeSegments[0]?.kind === 'literal' && block.relativeSegments[0].value === 'audit_logs';
        const isCollectionGroupAudit = block.relativeSegments.some((s) => s.kind === 'recursive')
          && block.relativeSegments.some((s) => s.kind === 'literal' && s.value === 'audit_logs');
        if (isNestedUnderAudit || isCollectionGroupAudit) {
          violations.push(
            `firestore.rules:${block.line}: overlapping match "${block.relativePath}" must not target audit_logs or its descendants`,
          );
        }
      }
      continue;
    }

    const deniedOps = new Set();
    for (const allowStmt of block.allows) {
      if (!allowStmt.isLiteralFalse) {
        violations.push(
          `firestore.rules:${allowStmt.line}: allow ${allowStmt.rawOps.join(', ')} on audit_logs must be strictly "if false;"`,
        );
      } else {
        for (const op of allowStmt.expandedOps) deniedOps.add(op);
      }
    }

    for (const requiredOp of REQUIRED_DENIED_OPS) {
      if (!deniedOps.has(requiredOp)) {
        violations.push(
          `firestore.rules:${block.line}: audit_logs rule must explicitly deny "${requiredOp}" with "if false;"`,
        );
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    rulesVersion: parsed.rulesVersion,
    auditMatchCount: exactAuditBlocks.length,
  };
}

const AUDIT_WRITER_FORBIDDEN_METHODS = new Set([
  'set',
  'update',
  'delete',
  'add',
  'batch',
  'runTransaction',
  'recursiveDelete',
  'bulkWriter',
]);

const AUDIT_READER_FORBIDDEN_METHODS = new Set([
  ...AUDIT_WRITER_FORBIDDEN_METHODS,
  'create',
]);

const AUDIT_LOGS_PATH_RE = /(^|\/)audit_logs(\/|$)/;

function normalizePosixPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
}

function walkTsAst(node, visitor) {
  if (!node) return;
  visitor(node);
  ts.forEachChild(node, (child) => walkTsAst(child, visitor));
}

function unwrapTsExpr(expr) {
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

function resolveStaticTsString(expr) {
  const target = unwrapTsExpr(expr);
  if (!target) return null;
  if (ts.isStringLiteral(target) || ts.isNoSubstitutionTemplateLiteral(target)) {
    return target.text;
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveStaticTsString(target.left);
    const right = resolveStaticTsString(target.right);
    if (left !== null && right !== null) return left + right;
  }
  if (ts.isCallExpression(target) && ts.isPropertyAccessExpression(target.expression)
    && target.expression.name.text === 'join' && target.arguments.length <= 1) {
    const arr = unwrapTsExpr(target.expression.expression);
    const sep = target.arguments.length === 1 ? resolveStaticTsString(target.arguments[0]) : ',';
    if (arr && ts.isArrayLiteralExpression(arr) && sep !== null) {
      const parts = arr.elements.map((el) => resolveStaticTsString(el));
      if (parts.every((p) => p !== null)) return parts.join(sep);
    }
  }
  return null;
}

function isTsIdentifierNamed(expr, name) {
  const target = unwrapTsExpr(expr);
  return Boolean(target && ts.isIdentifier(target) && target.text === name);
}

function isTsAncestor(ancestor, node) {
  let cur = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

function parseTsServerFile(label, source) {
  if (typeof source !== 'string') {
    return { sourceFile: null, error: `${label}: TypeScript source must be a string` };
  }
  const sourceFile = ts.createSourceFile(label, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diagnostics = sourceFile.parseDiagnostics ?? [];
  if (diagnostics.length > 0) {
    const msg = ts.flattenDiagnosticMessageText(diagnostics[0].messageText, ' ');
    return { sourceFile: null, error: `${label}: TypeScript parse error: ${msg}` };
  }
  return { sourceFile, error: null };
}

function findAuditLogsStringNodes(sourceFile) {
  const hits = [];
  walkTsAst(sourceFile, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (AUDIT_LOGS_PATH_RE.test(node.text)) {
        hits.push({ node, text: node.text });
      }
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const headText = node.head.text;
      const spanTexts = node.templateSpans.map((s) => s.literal.text);
      const joined = [headText, ...spanTexts].join('/');
      if (AUDIT_LOGS_PATH_RE.test(headText) || spanTexts.some((t) => AUDIT_LOGS_PATH_RE.test(t)) || AUDIT_LOGS_PATH_RE.test(joined)) {
        hits.push({ node, text: node.getText(sourceFile) });
      }
      return;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      // Only check outermost string-concat expression to avoid duplicate nested hits.
      if (node.parent && ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        return;
      }
      const folded = resolveStaticTsString(node);
      if (folded !== null && AUDIT_LOGS_PATH_RE.test(folded)) {
        hits.push({ node, text: folded });
      }
      return;
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'join') {
      const folded = resolveStaticTsString(node);
      if (folded !== null && AUDIT_LOGS_PATH_RE.test(folded)) {
        hits.push({ node, text: folded });
      }
    }
  });
  return hits;
}

function isCryptoHmacUpdate(propAccessNode) {
  if (propAccessNode.name.text !== 'update') return false;
  const recv = unwrapTsExpr(propAccessNode.expression);
  return Boolean(
    recv && ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression)
    && recv.expression.name.text === 'createHmac'
    && isTsIdentifierNamed(recv.expression.expression, 'crypto'),
  );
}

function inspectForbiddenFirestoreMutators(sourceFile, label, forbiddenMethods, violations) {
  walkTsAst(sourceFile, (node) => {
    if (ts.isPropertyAccessExpression(node) && forbiddenMethods.has(node.name.text)) {
      if (isCryptoHmacUpdate(node)) return;
      violations.push(`${label}: forbidden Firestore mutator property ".${node.name.text}" on audit_logs module`);
    }
    if (ts.isElementAccessExpression(node)) {
      const staticKey = resolveStaticTsString(node.argumentExpression);
      if (staticKey !== null && forbiddenMethods.has(staticKey)) {
        violations.push(`${label}: forbidden computed Firestore mutator access ["${staticKey}"] on audit_logs module`);
      } else if (!ts.isNumericLiteral(unwrapTsExpr(node.argumentExpression))) {
        violations.push(`${label}: dynamic or computed bracket access is forbidden on audit_logs module (fail-closed)`);
      }
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const keyName = node.propertyName
        ? (ts.isIdentifier(node.propertyName) || ts.isStringLiteral(node.propertyName) ? node.propertyName.text : null)
        : (ts.isIdentifier(node.name) ? node.name.text : null);
      if (keyName && forbiddenMethods.has(keyName)) {
        violations.push(`${label}: forbidden destructured Firestore mutator "${keyName}" on audit_logs module`);
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const targetObj = unwrapTsExpr(node.expression.expression);
      const method = node.expression.name.text;
      if ((isTsIdentifierNamed(targetObj, 'Reflect') && method === 'get')
        || (isTsIdentifierNamed(targetObj, 'Object') && method === 'getOwnPropertyDescriptor')) {
        violations.push(`${label}: reflective property access (${targetObj.text}.${method}) is forbidden on audit_logs module`);
      }
    }
  });
}

function createSingleFileChecker(fileName, sourceFile) {
  const host = {
    getSourceFile: (name) => (name === fileName ? sourceFile : undefined),
    writeFile: () => {},
    getCurrentDirectory: () => '',
    getDirectories: () => [],
    fileExists: (name) => name === fileName,
    readFile: (name) => (name === fileName ? sourceFile.text : undefined),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    getDefaultLibFileName: () => 'lib.d.ts',
  };
  const program = ts.createProgram([fileName], { noLib: true, target: ts.ScriptTarget.Latest }, host);
  return program.getTypeChecker();
}

function isConstVariableDeclaration(decl) {
  return Boolean(
    decl && ts.isVariableDeclaration(decl)
    && decl.parent && ts.isVariableDeclarationList(decl.parent)
    && (decl.parent.flags & ts.NodeFlags.Const) !== 0,
  );
}

function isSchemaParseCall(expr, checker, schemaSymbol) {
  const target = unwrapTsExpr(expr);
  if (!target || !ts.isCallExpression(target) || !ts.isPropertyAccessExpression(target.expression)) {
    return false;
  }
  if (target.expression.name.text !== 'parse' || target.arguments.length !== 1) return false;
  const receiver = unwrapTsExpr(target.expression.expression);
  if (!receiver || !ts.isIdentifier(receiver)) return false;
  return checker.getSymbolAtLocation(receiver) === schemaSymbol;
}

function isAuditLogsDocRefExpr(expr, checker, firestoreParamSymbol) {
  const target = unwrapTsExpr(expr);
  if (!target || !ts.isCallExpression(target) || !ts.isPropertyAccessExpression(target.expression)) {
    return false;
  }
  if (target.expression.name.text !== 'doc') return false;
  const colCall = unwrapTsExpr(target.expression.expression);
  if (!colCall || !ts.isCallExpression(colCall) || !ts.isPropertyAccessExpression(colCall.expression)) {
    return false;
  }
  if (colCall.expression.name.text !== 'collection' || colCall.arguments.length !== 1) return false;
  if (resolveStaticTsString(colCall.arguments[0]) !== 'audit_logs') return false;
  const dbIdent = unwrapTsExpr(colCall.expression.expression);
  return Boolean(dbIdent && ts.isIdentifier(dbIdent) && checker.getSymbolAtLocation(dbIdent) === firestoreParamSymbol);
}

function inspectCentralAuditWriterAst(label, sourceFile, violations) {
  inspectForbiddenFirestoreMutators(sourceFile, label, AUDIT_WRITER_FORBIDDEN_METHODS, violations);

  const checker = createSingleFileChecker(label, sourceFile);

  // 1. Locate top-level `const auditEventSchema = ...` and verify strict schema without raw userId.
  let schemaDecl = null;
  let appendFn = null;
  for (const stmt of sourceFile.statements) {
    if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === 'auditEventSchema' && decl.initializer) {
          schemaDecl = decl;
        }
      }
    }
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === 'appendAuditLog') {
      appendFn = stmt;
    }
  }

  let schemaHasStrict = false;
  let schemaHasActorPseudonym = false;
  let schemaHasUserId = false;
  if (schemaDecl?.initializer) {
    walkTsAst(schemaDecl.initializer, (inner) => {
      if (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression)
        && inner.expression.name.text === 'strict') {
        schemaHasStrict = true;
      }
      if (ts.isPropertyAssignment(inner)) {
        const key = ts.isIdentifier(inner.name) || ts.isStringLiteral(inner.name) ? inner.name.text : null;
        if (key === 'actorPseudonym') schemaHasActorPseudonym = true;
        if (key === 'userId') schemaHasUserId = true;
      }
    });
  }

  if (!schemaDecl || !schemaHasStrict || !schemaHasActorPseudonym) {
    violations.push(`${label}: auditEventSchema must enforce strict() schema with actorPseudonym`);
  }
  if (schemaHasUserId) {
    violations.push(`${label}: auditEventSchema must never persist a raw userId field`);
  }

  if (!appendFn || !appendFn.body || appendFn.parameters.length < 1 || !ts.isIdentifier(appendFn.parameters[0].name)) {
    violations.push('central append-only audit writer missing');
    return;
  }

  const schemaSymbol = schemaDecl ? checker.getSymbolAtLocation(schemaDecl.name) : undefined;
  const firestoreParamSymbol = checker.getSymbolAtLocation(appendFn.parameters[0].name);
  if (!schemaSymbol || !firestoreParamSymbol) {
    violations.push(`${label}: failed to resolve TypeScript symbols for auditEventSchema / appendAuditLog`);
    return;
  }

  // 2. Collect EVERY `.create(...)` call across the entire central writer module (no hidden unvalidated creates).
  const createCalls = [];
  walkTsAst(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'create') {
      createCalls.push(node);
    }
  });

  if (createCalls.length === 0) {
    violations.push('central append-only audit writer missing');
    return;
  }
  if (createCalls.length > 1) {
    violations.push(`${label}: expected exactly 1 validated ref.create(...) call in central audit writer (found ${createCalls.length})`);
  }

  let validBoundCreateCount = 0;
  const boundPayloadSymbols = new Set();

  for (const createCall of createCalls) {
    if (!isTsAncestor(appendFn.body, createCall)) {
      violations.push(`${label}: ref.create(...) outside appendAuditLog is forbidden`);
      continue;
    }
    if (createCall.arguments.length !== 1) {
      violations.push(`${label}: appendAuditLog ref.create(...) must pass exactly 1 validated payload argument`);
      continue;
    }

    // Verify receiver resolves to a const `firestore.collection('audit_logs').doc()` ref inside appendAuditLog.
    const refExpr = unwrapTsExpr(createCall.expression.expression);
    let refValid = false;
    if (isAuditLogsDocRefExpr(refExpr, checker, firestoreParamSymbol)) {
      refValid = true;
    } else if (refExpr && ts.isIdentifier(refExpr)) {
      const refSym = checker.getSymbolAtLocation(refExpr);
      const refDecl = refSym?.valueDeclaration;
      if (refDecl && isConstVariableDeclaration(refDecl) && isTsAncestor(appendFn.body, refDecl)
        && isAuditLogsDocRefExpr(refDecl.initializer, checker, firestoreParamSymbol)) {
        refValid = true;
      }
    }
    if (!refValid) {
      violations.push(`${label}: appendAuditLog .create(...) must target a const firestore.collection('audit_logs').doc() reference`);
      continue;
    }

    // Verify argument 0 resolves via TypeScript symbol binding to a const initialized by `auditEventSchema.parse(...)`
    // (or is directly inline `auditEventSchema.parse(...)`).
    const argExpr = unwrapTsExpr(createCall.arguments[0]);
    if (isSchemaParseCall(argExpr, checker, schemaSymbol)) {
      validBoundCreateCount += 1;
      continue;
    }

    if (argExpr && ts.isIdentifier(argExpr)) {
      const argSym = checker.getSymbolAtLocation(argExpr);
      const argDecl = argSym?.valueDeclaration;
      if (!argSym || !argDecl || !isTsAncestor(appendFn.body, argDecl)) {
        violations.push(`${label}: appendAuditLog ref.create(...) argument must resolve to a local const initialized by auditEventSchema.parse(...)`);
        continue;
      }
      if (!isConstVariableDeclaration(argDecl)) {
        violations.push(`${label}: appendAuditLog payload binding passed to ref.create(...) must be declared const (non-const binding rejected)`);
        continue;
      }
      if (!isSchemaParseCall(argDecl.initializer, checker, schemaSymbol)) {
        violations.push(`${label}: appendAuditLog ref.create(...) argument "${argExpr.text}" must be initialized directly by auditEventSchema.parse(...)`);
        continue;
      }
      boundPayloadSymbols.add(argSym);
      validBoundCreateCount += 1;
      continue;
    }

    violations.push(`${label}: appendAuditLog ref.create(...) must pass the exact const binding initialized by auditEventSchema.parse(...)`);
  }

  // 3. Reject any reassignment or in-place mutation of the validated payload symbol inside appendAuditLog.
  if (boundPayloadSymbols.size > 0) {
    walkTsAst(appendFn.body, (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const lhs = unwrapTsExpr(node.left);
        if (lhs && ts.isIdentifier(lhs) && boundPayloadSymbols.has(checker.getSymbolAtLocation(lhs))) {
          violations.push(`${label}: validated audit payload binding "${lhs.text}" must not be reassigned`);
        }
        if (lhs && (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs))) {
          const obj = unwrapTsExpr(lhs.expression);
          if (obj && ts.isIdentifier(obj) && boundPayloadSymbols.has(checker.getSymbolAtLocation(obj))) {
            violations.push(`${label}: validated audit payload binding "${obj.text}" must not be mutated after auditEventSchema.parse(...)`);
          }
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const targetObj = unwrapTsExpr(node.expression.expression);
        const method = node.expression.name.text;
        const mutatesArg0 = (isTsIdentifierNamed(targetObj, 'Object') && (method === 'assign' || method === 'defineProperty' || method === 'defineProperties' || method === 'setPrototypeOf'))
          || (isTsIdentifierNamed(targetObj, 'Reflect') && (method === 'set' || method === 'defineProperty' || method === 'deleteProperty' || method === 'setPrototypeOf'));
        if (mutatesArg0 && node.arguments.length >= 1) {
          const a0 = unwrapTsExpr(node.arguments[0]);
          if (a0 && ts.isIdentifier(a0) && boundPayloadSymbols.has(checker.getSymbolAtLocation(a0))) {
            violations.push(`${label}: validated audit payload binding "${a0.text}" must not be mutated via ${targetObj.text}.${method}(...)`);
          }
        }
      }
    });
  }

  if (validBoundCreateCount !== 1) {
    violations.push(`${label}: appendAuditLog must have exactly 1 schema-validated ref.create(payload) call`);
  }
}

function inspectTrustAndSafetyArt17ExceptionAst(label, sourceFile, violations) {
  let purgeFn = null;
  let loescheAbfrageFn = null;
  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === 'purgeAccountData') purgeFn = stmt;
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === 'loescheAbfrage') loescheAbfrageFn = stmt;
  }

  if (!purgeFn || !purgeFn.body || purgeFn.parameters.length < 1 || !ts.isIdentifier(purgeFn.parameters[0].name)) {
    violations.push(`${label}: exported purgeAccountData(uid, ...) missing for Art. 17 legacy audit_logs boundary`);
    return;
  }
  const uidParam = purgeFn.parameters[0].name.text;

  // Verify loescheAbfrage(query) only reads query.limit(BATCH).get() and deletes matched refs via batch.delete(d.ref).
  if (!loescheAbfrageFn || !loescheAbfrageFn.body || loescheAbfrageFn.parameters.length !== 1 || !ts.isIdentifier(loescheAbfrageFn.parameters[0].name)) {
    violations.push(`${label}: loescheAbfrage(query) helper missing or malformed`);
    return;
  }
  const queryParam = loescheAbfrageFn.parameters[0].name.text;
  let helperQueriesParam = false;
  let helperMutatesViaUpdateOrSet = false;
  let helperHardcodesCollection = false;
  walkTsAst(loescheAbfrageFn.body, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const m = node.expression.name.text;
      if (m === 'limit' && isTsIdentifierNamed(node.expression.expression, queryParam)) {
        helperQueriesParam = true;
      }
      if (m === 'update' || m === 'set' || m === 'create' || m === 'add') {
        helperMutatesViaUpdateOrSet = true;
      }
      if (m === 'collection') {
        helperHardcodesCollection = true;
      }
    }
  });
  if (!helperQueriesParam || helperMutatesViaUpdateOrSet || helperHardcodesCollection) {
    violations.push(`${label}: loescheAbfrage(query) must only delete documents matched by the caller-supplied query`);
  }

  // Locate EVERY `audit_logs` string/template/concat reference in trustAndSafety.ts.
  const hits = findAuditLogsStringNodes(sourceFile);
  if (hits.length === 0) {
    violations.push(`${label}: expected bounded Art. 17 legacy audit_logs.where('userId', '==', ${uidParam}) exception missing`);
    return;
  }
  if (hits.length > 1) {
    violations.push(`${label}: multiple (${hits.length}) audit_logs references found; only the single bounded Art. 17 legacy userId deletion exception is permitted`);
  }

  let validArt17LegacyDeleteCount = 0;
  for (const { node } of hits) {
    // Must sit strictly inside purgeAccountData.
    if (!isTsAncestor(purgeFn.body, node)) {
      violations.push(`${label}: audit_logs access outside purgeAccountData is forbidden`);
      continue;
    }

    // Exact AST chain required:
    // loescheAbfrage(<db>.collection('audit_logs').where('userId', '==', <uidParam>))
    const colCall = node.parent;
    const isCollectionCall = Boolean(
      colCall && ts.isCallExpression(colCall)
      && colCall.arguments.length === 1 && unwrapTsExpr(colCall.arguments[0]) === node
      && ts.isPropertyAccessExpression(colCall.expression)
      && colCall.expression.name.text === 'collection'
      && resolveStaticTsString(node) === 'audit_logs',
    );
    if (!isCollectionCall) {
      violations.push(`${label}: audit_logs must not be aliased, concatenated, or accessed outside collection('audit_logs').where('userId', '==', ${uidParam})`);
      continue;
    }

    const whereProp = colCall.parent;
    const whereCall = whereProp?.parent;
    const isStrictLegacyWhere = Boolean(
      whereProp && ts.isPropertyAccessExpression(whereProp) && whereProp.name.text === 'where'
      && whereCall && ts.isCallExpression(whereCall) && whereCall.expression === whereProp
      && whereCall.arguments.length === 3
      && resolveStaticTsString(whereCall.arguments[0]) === 'userId'
      && resolveStaticTsString(whereCall.arguments[1]) === '=='
      && isTsIdentifierNamed(whereCall.arguments[2], uidParam),
    );
    if (!isStrictLegacyWhere) {
      violations.push(`${label}: Art. 17 audit_logs exception must be strictly bounded to .where('userId', '==', ${uidParam}) (unbounded deletion, actorPseudonym queries, updates, or aliasing are forbidden)`);
      continue;
    }

    const outerCall = whereCall.parent;
    const isLoescheAbfrageCall = Boolean(
      outerCall && ts.isCallExpression(outerCall)
      && isTsIdentifierNamed(outerCall.expression, 'loescheAbfrage')
      && outerCall.arguments.length === 1
      && unwrapTsExpr(outerCall.arguments[0]) === whereCall,
    );
    if (!isLoescheAbfrageCall) {
      violations.push(`${label}: Art. 17 legacy audit_logs query must be passed directly to loescheAbfrage(...) without aliasing or mutation`);
      continue;
    }

    validArt17LegacyDeleteCount += 1;
  }

  if (validArt17LegacyDeleteCount !== 1) {
    violations.push(`${label}: expected exactly 1 valid bounded Art. 17 legacy audit_logs.where('userId', '==', ${uidParam}) deletion`);
  }
}

export function inspectServerAuditLogMutationBoundary(serverFiles) {
  const violations = [];
  if (!Array.isArray(serverFiles) || serverFiles.length === 0) {
    return { ok: false, violations: ['server audit_logs AST boundary: no server TypeScript files provided'], inspectedFiles: 0 };
  }

  let sawWriter = false;
  for (const entry of serverFiles) {
    const label = normalizePosixPath(entry.path);
    const { sourceFile, error } = parseTsServerFile(label, entry.source);
    if (error || !sourceFile) {
      violations.push(error ?? `${label}: TypeScript parse error`);
      continue;
    }

    if (label === 'src/server/platform/auditLog.ts') {
      sawWriter = true;
      inspectCentralAuditWriterAst(label, sourceFile, violations);
      continue;
    }

    if (label === 'src/server/routes/auditLogs.ts') {
      inspectForbiddenFirestoreMutators(sourceFile, label, AUDIT_READER_FORBIDDEN_METHODS, violations);
      continue;
    }

    if (label === 'src/server/trustAndSafety.ts') {
      inspectTrustAndSafetyArt17ExceptionAst(label, sourceFile, violations);
      continue;
    }

    // All other server and Cloud Functions files must NEVER reference `audit_logs` directly
    // (operational writes must flow exclusively through appendAuditLog).
    const hits = findAuditLogsStringNodes(sourceFile);
    if (hits.length > 0) {
      violations.push(
        `${label}: direct "audit_logs" collection/document reference is forbidden outside auditLog.ts, auditLogs.ts, and the bounded Art. 17 exception in trustAndSafety.ts (found: ${hits[0].text})`,
      );
    }
  }

  if (!sawWriter) {
    violations.push('central append-only audit writer missing');
  }

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    inspectedFiles: serverFiles.length,
  };
}

export function collectServerAuditLogFiles(rootDir) {
  const results = [];
  const serverEntry = resolve(rootDir, 'server.ts');
  if (existsSync(serverEntry)) {
    results.push({ path: 'server.ts', source: readFileSync(serverEntry, 'utf8') });
  }

  function walkDir(dirPath) {
    if (!existsSync(dirPath)) return;
    const entries = readdirSync(dirPath).sort();
    for (const name of entries) {
      const fullPath = join(dirPath, name);
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        if (name === 'node_modules' || name === 'dist' || name === 'lib') continue;
        walkDir(fullPath);
      } else if (st.isFile() && name.endsWith('.ts')) {
        const relPath = normalizePosixPath(relative(rootDir, fullPath));
        results.push({ path: relPath, source: readFileSync(fullPath, 'utf8') });
      }
    }
  }

  walkDir(resolve(rootDir, 'src/server'));
  walkDir(resolve(rootDir, 'functions/src'));
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

export function inspectAuditLogImmutability(sources) {
  const violations = [];
  const rulesResult = inspectAuditLogsRuleBoundary(sources.rulesSource);
  violations.push(...rulesResult.violations);

  const consent = sources.consentSource ?? '';
  const consentWrites = [...consent.matchAll(/tx\.set\(auditLogRef,\s*\{([\s\S]*?)\}\);/g)].map((m) => m[1]);
  if (!consentWrites.length) violations.push('consent audit writes missing');
  if (consentWrites.some((body) => /\buserId\b/.test(body))) {
    violations.push('consent audit log must never persist a raw userId');
  }
  if (!consent.includes('subjectPseudonym')) {
    violations.push('consent audit pseudonym boundary missing');
  }

  let serverFiles;
  if (Array.isArray(sources.serverFiles)) {
    serverFiles = sources.serverFiles;
  } else {
    serverFiles = [];
    if (sources.auditLogSource !== undefined) {
      serverFiles.push({ path: 'src/server/platform/auditLog.ts', source: sources.auditLogSource });
    }
    if (sources.messagesSource !== undefined) {
      serverFiles.push({ path: 'src/server/messages.ts', source: sources.messagesSource });
    }
    if (sources.passwordResetSource !== undefined) {
      serverFiles.push({ path: 'src/server/passwordReset.ts', source: sources.passwordResetSource });
    }
    if (sources.trustAndSafetySource !== undefined) {
      serverFiles.push({ path: 'src/server/trustAndSafety.ts', source: sources.trustAndSafetySource });
    }
    if (sources.auditLogsRouteSource !== undefined) {
      serverFiles.push({ path: 'src/server/routes/auditLogs.ts', source: sources.auditLogsRouteSource });
    }
  }

  const serverResult = inspectServerAuditLogMutationBoundary(serverFiles);
  violations.push(...serverResult.violations);

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    rulesVersion: rulesResult.rulesVersion,
    inspectedServerFiles: serverResult.inspectedFiles,
  };
}

function runCli() {
  const phase2Dir = process.cwd();
  const result = inspectAuditLogImmutability({
    rulesSource: readFileSync('firestore.rules', 'utf8'),
    consentSource: readFileSync('src/server/platform/consentEngine.ts', 'utf8'),
    serverFiles: collectServerAuditLogFiles(phase2Dir),
  });
  if (!result.ok) {
    for (const v of result.violations) logError(`AUDIT-LOG BOUNDARY FAIL: ${v}`);
    process.exit(1);
  }
  log(`Audit log append-only boundary: PASS (rules_version=${result.rulesVersion}; ${result.inspectedServerFiles} server/Functions TS files AST-verified)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli();
}
