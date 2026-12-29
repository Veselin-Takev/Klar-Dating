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
 * - Preserves server-side append-only `audit_logs` write checks (`ref.create(payload)`,
 *   consent pseudonymization, no direct update/delete in checked server modules).
 *
 * Supported vs unsupported constructs (fail-closed):
 * - Supports standard `service cloud.firestore`, `rules_version` `'1'`/`'2'`, literal
 *   hyphenated/dotted path segments, emulator-validated `/databases/(default)/documents`,
 *   and standard `request.auth == null` / `request.auth.uid` expressions.
 * - Intentionally fails closed on malformed syntax, unbalanced delimiters, missing `;`,
 *   non-allowlisted `request.auth.token` paths, aliasing of `request`/`request.auth`,
 *   non-literal false expressions (`!true`, `false || false`), and non-default
 *   parenthesized path segments.
 *
 * Limitations & maintenance:
 * - This gate is a narrow structural/lexical contract, NOT a full CEL evaluator,
 *   whole-program formal verifier, or interprocedural taint analyzer.
 * - Any intentional refactor of Firestore Rules or allowlisted claims must update
 *   this contract and `check-audit-log-immutability.test.mjs` together.
 */
import { error as logError, log } from 'node:console';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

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

  for (const [label, source] of [
    ['src/server/messages.ts', sources.messagesSource ?? ''],
    ['src/server/passwordReset.ts', sources.passwordResetSource ?? ''],
  ]) {
    if (/collection\(['"]audit_logs['"]\)\.(?:doc\([^)]*\)\.)?(?:update|delete)/.test(source)) {
      violations.push(`${label} mutates audit_logs directly`);
    }
  }

  if (!(sources.auditLogSource ?? '').includes('ref.create(payload)')) {
    violations.push('central append-only audit writer missing');
  }

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    rulesVersion: rulesResult.rulesVersion,
  };
}

function runCli() {
  const result = inspectAuditLogImmutability({
    rulesSource: readFileSync('firestore.rules', 'utf8'),
    consentSource: readFileSync('src/server/platform/consentEngine.ts', 'utf8'),
    messagesSource: readFileSync('src/server/messages.ts', 'utf8'),
    passwordResetSource: readFileSync('src/server/passwordReset.ts', 'utf8'),
    auditLogSource: readFileSync('src/server/platform/auditLog.ts', 'utf8'),
  });
  if (!result.ok) {
    for (const v of result.violations) logError(`AUDIT-LOG BOUNDARY FAIL: ${v}`);
    process.exit(1);
  }
  log(`Audit log append-only boundary: PASS (rules_version=${result.rulesVersion})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli();
}
