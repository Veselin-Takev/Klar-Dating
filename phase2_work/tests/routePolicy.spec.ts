import { describe, expect, it } from 'vitest';
import {
  canonicalApiPolicyPath,
  extractRawPathname,
  hasCanonicalProtectedPrefix,
  hasMalformedApiPath,
  hasTrailingSlashApiPath,
  hasUppercaseStaticApiSegment,
  isExactCanonicalApiPath,
  matchesPublicPartnerEndpoint,
  targetsApiNamespace,
  targetsProtectedNamespace,
} from '../src/server/routePolicy';

describe('routePolicy — strict API path canonicalization (FIND-01)', () => {
  it('preserves query strings cleanly by inspecting only pathname before ?', () => {
    expect(extractRawPathname('/api/ai-coach?foo=Bar&X=1')).toBe('/api/ai-coach');
    expect(hasMalformedApiPath('/api/ai-coach?redirect=https://example.com//x')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/ai-coach?Debug=TRUE')).toBe(false);
    expect(isExactCanonicalApiPath('/api/ai-coach?foo=Bar')).toBe(true);
  });

  it('flags repeated slashes, backslashes, NUL bytes, encoded separators, and dot traversal as malformed', () => {
    for (const bad of [
      '/api//ai-coach',
      '/api///translate',
      '//api/ai-coach',
      '/api/ai-coach//',
      '/api/ai-coach%2F',
      '/api/ai-coach%2fextra',
      '/api/ai-coach%5c',
      '/api/ai-coach\\foo',
      '/api/ai-coach%00',
      '/api/../ai-coach',
      '/api/./ai-coach',
      '/api/%2e%2e/ai-coach',
      '',
    ]) {
      expect(hasMalformedApiPath(bad), `expected malformed: ${bad}`).toBe(true);
      expect(isExactCanonicalApiPath(bad), `expected non-canonical: ${bad}`).toBe(false);
    }
  });

  it('flags trailing slashes and uppercase static segments without lowercasing dynamic parameters', () => {
    expect(hasTrailingSlashApiPath('/api/ai-coach/')).toBe(true);
    expect(hasTrailingSlashApiPath('/api/translate/')).toBe(true);
    expect(hasTrailingSlashApiPath('/api/ai-coach')).toBe(false);

    expect(hasUppercaseStaticApiSegment('/api/AI-COACH')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/API/ai-coach')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/api/GATE/ANSWER')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/api/CHATS/ChatAbC123')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/api/legal-updates/UpdAbC1/ACKNOWLEDGE')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/api/admin/partners/CampAbC1/DISABLE')).toBe(true);

    // Dynamic parameter segments retain uppercase characters cleanly
    expect(hasUppercaseStaticApiSegment('/api/chats/ChatAbC123')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/profile-media/UidAbC123/klar-media%3Av1%3AAbCdEf')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/date-plans/PlanAbC1')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/date-availability/AvailAbC1')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/legal-updates/UpdAbC1/acknowledge')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/partner/open/CampAbC1')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/admin/partners/PartAbC1')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/api/admin/partners/PartAbC1/disable')).toBe(false);
    expect(isExactCanonicalApiPath('/api/chats/ChatAbC123')).toBe(true);
    expect(isExactCanonicalApiPath('/api/profile-media/UidAbC123/klar-media%3Av1%3AAbCdEf')).toBe(true);
  });

  it('detects case-insensitive /api and protected non-API namespaces (/internal, /vertraege)', () => {
    expect(targetsApiNamespace('/api/ai-coach')).toBe(true);
    expect(targetsApiNamespace('/API/ai-coach')).toBe(true);
    expect(targetsApiNamespace('//api/ai-coach')).toBe(true);
    expect(targetsApiNamespace('/vertraege/kuendigen')).toBe(false);
    expect(targetsApiNamespace('/assets/index.js')).toBe(false);

    // RR-05: protected non-API namespaces covered by early path hygiene
    for (const p of [
      '/api/health',
      '/internal/compliance/drain',
      '/INTERNAL/compliance/drain',
      '//internal/kyc/reconcile',
      '/internal/verification/object-finalized',
      '/vertraege/kuendigen',
      '/VERTRAEGE/kuendigen',
      '//vertraege/erklaerung',
    ]) {
      expect(targetsProtectedNamespace(p), p).toBe(true);
    }
    expect(targetsProtectedNamespace('/assets/index.js')).toBe(false);
    expect(targetsProtectedNamespace('/login')).toBe(false);

    expect(hasCanonicalProtectedPrefix('/internal/compliance/drain')).toBe(true);
    expect(hasCanonicalProtectedPrefix('/vertraege/kuendigen')).toBe(true);
    expect(hasCanonicalProtectedPrefix('/INTERNAL/compliance/drain')).toBe(false);
    expect(hasCanonicalProtectedPrefix('/VERTRAEGE/kuendigen')).toBe(false);

    expect(hasUppercaseStaticApiSegment('/internal/compliance/drain')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/vertraege/kuendigen')).toBe(false);
    expect(hasUppercaseStaticApiSegment('/internal/COMPLIANCE/drain')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/INTERNAL/compliance/drain')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/vertraege/KUENDIGEN')).toBe(true);
    expect(hasUppercaseStaticApiSegment('/VERTRAEGE/kuendigen')).toBe(true);
  });

  it('never allows non-canonical paths to match public partner exemptions', () => {
    expect(matchesPublicPartnerEndpoint('/api/partner/click/' + 'a'.repeat(64))).toBe(true);
    expect(matchesPublicPartnerEndpoint('/api/partner/webhook/demo-partner')).toBe(true);
    expect(matchesPublicPartnerEndpoint('/api/PARTNER/click/' + 'a'.repeat(64))).toBe(false);
    expect(matchesPublicPartnerEndpoint('/api/partner/click/' + 'a'.repeat(64) + '/')).toBe(false);
    expect(matchesPublicPartnerEndpoint('/api/partner//click/' + 'a'.repeat(64))).toBe(false);
  });

  it('canonicalizes restriction policy keys consistently across variants', () => {
    expect(canonicalApiPolicyPath('/api/AI-COACH/')).toBe('/api/ai-coach');
    expect(canonicalApiPolicyPath('/api//GATE//ANSWER?x=1')).toBe('/api/gate/answer');
    expect(canonicalApiPolicyPath('/api/TRANSLATE/')).toBe('/api/translate');
    expect(canonicalApiPolicyPath('/api/../ai-coach')).toBeNull();
    expect(canonicalApiPolicyPath('/api/ai-coach%2F')).toBeNull();
  });
});
