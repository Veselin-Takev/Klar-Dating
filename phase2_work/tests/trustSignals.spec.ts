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

  it('matches and mismatches Cyrillic names using Unicode letter tokens', () => {
    expect(evaluateSsoNamePlausibility('Алексей Петров', 'алексей петров', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'match' });
    expect(evaluateSsoNamePlausibility('Алексей Петров', 'Мария Иванова', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'mismatch' });
  });

  it('strips Arabic combining diacritics before comparing names', () => {
    expect(evaluateSsoNamePlausibility('عَلِيّ مُحَمَّد', 'علي محمد', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'match' });
  });

  it('treats each space-free CJK name as one token rather than inventing a partial match', () => {
    // Current implementation tokenizes only on whitespace: a shared CJK substring is not a shared token.
    expect(evaluateSsoNamePlausibility('山田太郎', '山田花子', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'mismatch' });
    expect(evaluateSsoNamePlausibility('山田太郎', '山田太郎', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'match' });
  });

  it.each(['', '   ', '!!!', '… — !!!'])('returns unavailable when a name contains no letters or numbers (%j)', invalidName => {
    expect(evaluateSsoNamePlausibility(invalidName, 'Alice Smith', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'unavailable' });
  });

  it('returns unavailable when the registered name contains only punctuation', () => {
    expect(evaluateSsoNamePlausibility('Alice Smith', '?! … —', evaluatedAt))
      .toMatchObject({ nameMatchStatus: 'unavailable' });
  });
});

describe('trust-signal UI feature flag', () => {
  it('is disabled unless explicitly set to true', () => {
    expect(isTrustSignalsUiEnabled(undefined)).toBe(false);
    expect(isTrustSignalsUiEnabled('false')).toBe(false);
    expect(isTrustSignalsUiEnabled('true')).toBe(true);
  });
});
