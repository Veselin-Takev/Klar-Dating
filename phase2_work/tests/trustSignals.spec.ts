import { describe, expect, it } from 'vitest';
import {
  evaluateSsoNamePlausibility,
  isTrustSignalsUiEnabled,
} from '../src/server/services/trustSignals';

const evaluatedAt = new Date('2026-12-23T10:00:00.000Z');

describe('evaluateSsoNamePlausibility', () => {
  it('returns match for an exact normalized name', () => {
    expect(evaluateSsoNamePlausibility('  Alice Smith ', 'alice smith', evaluatedAt)).toEqual({
      nameMatchStatus: 'match',
      evaluatedAt: '2026-12-23T10:00:00.000Z',
    });
  });

  it('returns partial when at least one normalized token is shared', () => {
    expect(evaluateSsoNamePlausibility('Alice Marie Smith', 'Alice Smith', evaluatedAt)).toMatchObject({
      nameMatchStatus: 'partial',
    });
  });

  it('keeps nickname and privacy-alias differences as a soft mismatch signal', () => {
    expect(() => evaluateSsoNamePlausibility('Alex Morgan', 'Starlight', evaluatedAt)).not.toThrow();
    expect(evaluateSsoNamePlausibility('Alex Morgan', 'Starlight', evaluatedAt)).toMatchObject({
      nameMatchStatus: 'mismatch',
    });
  });

  it('returns unavailable when the SSO name claim is absent', () => {
    expect(evaluateSsoNamePlausibility(undefined, 'Alice Smith', evaluatedAt)).toMatchObject({
      nameMatchStatus: 'unavailable',
    });
  });

  it('returns unavailable when the registered display name is absent', () => {
    expect(evaluateSsoNamePlausibility('Alice Smith', null, evaluatedAt)).toMatchObject({
      nameMatchStatus: 'unavailable',
    });
  });

  it('normalizes accents, punctuation and case without changing the source values', () => {
    expect(evaluateSsoNamePlausibility('Élodie O’Neil', 'elodie o neil', evaluatedAt)).toMatchObject({
      nameMatchStatus: 'match',
    });
  });
});

describe('trust-signal UI feature flag', () => {
  it('is disabled unless explicitly set to true', () => {
    expect(isTrustSignalsUiEnabled(undefined)).toBe(false);
    expect(isTrustSignalsUiEnabled('false')).toBe(false);
    expect(isTrustSignalsUiEnabled('true')).toBe(true);
  });
});
