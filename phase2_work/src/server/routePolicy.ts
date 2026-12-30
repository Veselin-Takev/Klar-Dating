// ═══════════════════════════════════════════════════════════════════════════
// Klar — Centralized API Route Policy & Path Canonicalization (FIND-01)
//
// Pure, dependency-free module so route-policy decisions are deterministic,
// shared across Express middleware, gastrechte.ts, kontingente.ts, and
// unit-testable without Firebase or Express.
//
// Contract (Decision 3):
// - Repeated slashes, backslashes, NUL bytes, encoded path separators
//   (%2f / %5c), and dot-segments (./ .. / %2e) are malformed -> HTTP 400.
// - Uppercase static route segments and trailing slashes -> HTTP 404.
// - Dynamic route parameters (:uid, :mediaRef, :chatId, :planId, :id,
//   :updateId, :token, :slug, :campaignId) retain their original case.
// - Query strings are never mutated or rejected by path validation.
// ═══════════════════════════════════════════════════════════════════════════

const API_PREFIX_CI = /^\/+api(?:\/|$|%2f)/i;
const PROTECTED_NAMESPACE_CI = /^\/+(?:api|internal|vertraege)(?:\/|$|%2f)/i;
const ENCODED_SEPARATOR_OR_NUL = /%(?:00|2f|5c)/i;
const ENCODED_DOT_SEGMENT = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i;

/**
 * Known parameterized `/api/...` route shapes where specific path segments
 * hold dynamic identifiers that may legitimately contain uppercase characters.
 * Indices are 0-based relative to the segments AFTER `/api/`.
 */
const DYNAMIC_PARAM_ROUTE_PATTERNS: ReadonlyArray<{
  readonly length: number;
  readonly staticSegments: Readonly<Record<number, string>>;
  readonly dynamicIndices: ReadonlySet<number>;
}> = [
  // /api/profile-media/:uid/:mediaRef
  { length: 3, staticSegments: { 0: 'profile-media' }, dynamicIndices: new Set([1, 2]) },
  // /api/chats/:chatId
  { length: 2, staticSegments: { 0: 'chats' }, dynamicIndices: new Set([1]) },
  // /api/date-plans/:planId
  { length: 2, staticSegments: { 0: 'date-plans' }, dynamicIndices: new Set([1]) },
  // /api/date-availability/:id
  { length: 2, staticSegments: { 0: 'date-availability' }, dynamicIndices: new Set([1]) },
  // /api/legal-updates/:updateId/acknowledge
  { length: 3, staticSegments: { 0: 'legal-updates', 2: 'acknowledge' }, dynamicIndices: new Set([1]) },
  // /api/partner/click/:token
  { length: 3, staticSegments: { 0: 'partner', 1: 'click' }, dynamicIndices: new Set([2]) },
  // /api/partner/webhook/:slug
  { length: 3, staticSegments: { 0: 'partner', 1: 'webhook' }, dynamicIndices: new Set([2]) },
  // /api/partner/open/:campaignId
  { length: 3, staticSegments: { 0: 'partner', 1: 'open' }, dynamicIndices: new Set([2]) },
  // /api/admin/partners/:id
  { length: 3, staticSegments: { 0: 'admin', 1: 'partners' }, dynamicIndices: new Set([2]) },
  // /api/admin/partners/:id/disable
  { length: 4, staticSegments: { 0: 'admin', 1: 'partners', 3: 'disable' }, dynamicIndices: new Set([2]) },
];

/**
 * Explicit parameterized route allowlist for protected non-API namespaces
 * (`/internal/*` and `/vertraege/*`) enforced by FINDING-04 / RR-03 route parity:
 * - `/internal/*` intentionally disallows dynamic route parameters entirely.
 * - `/vertraege/*` permits only `/vertraege/:action`, which strictly allowlists
 *   lowercase `'kuendigen' | 'widerrufen'` in `contracts.ts` and remains subject
 *   to lowercase-only enforcement in `hasUppercaseStaticApiSegment()`.
 */
export const PROTECTED_NON_API_PARAM_ROUTES: readonly string[] = [
  '/vertraege/:action',
];

/** Extracts the raw pathname before `?` without decoding or normalizing it. */
export function extractRawPathname(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const queryIndex = rawUrl.indexOf('?');
  return queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
}

/** True when the original request target addresses `/api` (case-insensitively). */
export function targetsApiNamespace(rawUrl: unknown): boolean {
  const pathname = extractRawPathname(rawUrl);
  return API_PREFIX_CI.test(pathname);
}

/**
 * True when the original request target addresses any protected server namespace
 * (`/api`, `/internal`, or `/vertraege`, case-insensitively) subject to early
 * path-hygiene enforcement (RR-05).
 */
export function targetsProtectedNamespace(rawUrl: unknown): boolean {
  const pathname = extractRawPathname(rawUrl);
  return PROTECTED_NAMESPACE_CI.test(pathname);
}

/**
 * True when the pathname starts with an exact canonical lowercase protected
 * namespace prefix (`/api`, `/internal`, or `/vertraege`).
 */
export function hasCanonicalProtectedPrefix(rawUrl: unknown): boolean {
  const pathname = extractRawPathname(rawUrl);
  return pathname === '/api'
    || pathname.startsWith('/api/')
    || pathname === '/internal'
    || pathname.startsWith('/internal/')
    || pathname === '/vertraege'
    || pathname.startsWith('/vertraege/');
}

/**
 * True when the raw pathname contains repeated slashes (`//`), backslashes,
 * NUL bytes, encoded path separators (`%2f`/`%5c`), or dot-traversal segments.
 */
export function hasMalformedApiPath(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return true;
  const pathname = extractRawPathname(rawUrl);
  if (!pathname.startsWith('/')) return true;
  if (pathname.includes('\0') || pathname.includes('\\') || pathname.includes('//')) return true;
  if (ENCODED_SEPARATOR_OR_NUL.test(pathname)) return true;
  if (ENCODED_DOT_SEGMENT.test(pathname)) return true;
  return false;
}

/** True when an `/api/...` pathname carries a trailing slash. */
export function hasTrailingSlashApiPath(rawUrl: unknown): boolean {
  const pathname = extractRawPathname(rawUrl);
  return pathname.length > 1 && pathname.endsWith('/');
}

/**
 * True when any static segment of a protected pathname (`/api/...`,
 * `/internal/...`, `/vertraege/...`) contains uppercase ASCII characters
 * (including uppercase namespace prefixes such as `/API/...`, `/INTERNAL/...`,
 * `/VERTRAEGE/...`). Dynamic parameter values in known `/api/...` parameterized
 * routes retain their original case and are never rejected.
 */
export function hasUppercaseStaticApiSegment(rawUrl: unknown): boolean {
  const pathname = extractRawPathname(rawUrl);
  if (!pathname.startsWith('/')) return false;

  if (pathname === '/internal' || pathname.startsWith('/internal/')
    || pathname === '/vertraege' || pathname.startsWith('/vertraege/')) {
    return /[A-Z]/.test(pathname);
  }

  if (!pathname.startsWith('/api/') && pathname !== '/api') {
    return PROTECTED_NAMESPACE_CI.test(pathname);
  }
  if (pathname === '/api') return false;

  const afterApi = pathname.slice('/api/'.length);
  const segments = afterApi.split('/');

  for (const pattern of DYNAMIC_PARAM_ROUTE_PATTERNS) {
    if (segments.length !== pattern.length) continue;
    let staticPrefixMatchesCaseInsensitive = true;
    let staticHasUppercase = false;
    for (const [idxStr, expected] of Object.entries(pattern.staticSegments)) {
      const idx = Number(idxStr);
      const actual = segments[idx] ?? '';
      if (actual.toLowerCase() !== expected) {
        staticPrefixMatchesCaseInsensitive = false;
        break;
      }
      if (actual !== expected) {
        staticHasUppercase = true;
      }
    }
    if (staticPrefixMatchesCaseInsensitive) {
      return staticHasUppercase;
    }
  }

  return segments.some((segment) => /[A-Z]/.test(segment));
}

/**
 * True only when the pathname is already in exact canonical lowercase form
 * with no malformed characters, no trailing slash, and no uppercase static
 * segments. Used to gate security exemptions (`OEFFENTLICH`, `OHNE_ALTERSPRUEFUNG`)
 * so non-canonical variants can never bypass authentication or age checks.
 */
export function isExactCanonicalApiPath(rawUrl: unknown): boolean {
  if (hasMalformedApiPath(rawUrl)) return false;
  const pathname = extractRawPathname(rawUrl);
  if (!pathname.startsWith('/api/')) return false;
  if (hasTrailingSlashApiPath(pathname)) return false;
  if (hasUppercaseStaticApiSegment(pathname)) return false;
  return true;
}

/**
 * Strict check for public partner endpoints (`/api/partner/click/:token`,
 * `/api/partner/webhook/:slug`) requiring exact lowercase static prefixes and
 * no malformed path characters.
 */
export function matchesPublicPartnerEndpoint(rawUrl: unknown): boolean {
  if (!isExactCanonicalApiPath(rawUrl)) return false;
  const pathname = extractRawPathname(rawUrl);
  return pathname.startsWith('/api/partner/click/') || pathname.startsWith('/api/partner/webhook/');
}

/**
 * Canonical policy identity for fail-closed restriction lookups (`KI_ENDPUNKTE`,
 * `GAST_GESPERRT`, `topfFuer`, `gastDarf`). Always returns lowercase, single-slash,
 * trailing-slash-free `/api/...` form, or `null` for invalid/traversal inputs.
 */
export function canonicalApiPolicyPath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string' || rawPath.length === 0) return null;
  const pathname = extractRawPathname(rawPath);
  if (!pathname.startsWith('/')) return null;
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  if (ENCODED_SEPARATOR_OR_NUL.test(pathname) || ENCODED_DOT_SEGMENT.test(pathname)) return null;

  const collapsed = pathname.replace(/\/{2,}/g, '/');
  const trimmed = collapsed.length > 1 && collapsed.endsWith('/')
    ? collapsed.slice(0, -1)
    : collapsed;
  const lowered = trimmed.toLowerCase();
  if (!lowered.startsWith('/api')) return null;
  return lowered;
}
