import { describe, expect, it } from 'vitest';
import {
  computeWeeklyActivityDots,
  filterTimelineEntries,
  parseAdminSystemEvents,
  parseCoachJournalEntries,
  parseDailyCheckins,
  parseDailyMoodForDate,
  parseDashboardOnboardingState,
  parseDateReflections,
  parsePastDatesArchive,
  parseQuickReplies,
  parseSafeTimerState,
  parseSentimentHistory,
  parseStringList,
  parseTimelineEntries,
} from './storageParsers';

describe('storageParsers pure logic', () => {
  it('parses coach journal entries and filters malformed records', () => {
    expect(parseCoachJournalEntries(null)).toEqual([]);
    expect(parseCoachJournalEntries('not json')).toEqual([]);
    expect(parseCoachJournalEntries('{}')).toEqual([]);

    const mixed = JSON.stringify([
      {
        id: 'j1',
        profileId: 'p1',
        partnerName: 'Alex',
        date: '2026-05-10T10:00:00.000Z',
        pros: ['Gutes Gespräch'],
        cons: [],
        recap: 'Sehr angenehm',
      },
      { id: 'bad', profileId: 'p1', date: '2026-05-10', pros: [123], cons: [], recap: 'invalid pros' },
      null,
    ]);
    expect(parseCoachJournalEntries(mixed)).toHaveLength(1);
    expect(parseCoachJournalEntries(mixed)[0]?.id).toBe('j1');
  });

  it('parses string lists safely', () => {
    expect(parseStringList(null)).toEqual([]);
    expect(parseStringList('[1, "Hallo", null, "Welt"]')).toEqual(['Hallo', 'Welt']);
    expect(parseStringList('{"a":1}')).toEqual([]);
  });

  it('matches daily mood only for the active calendar date', () => {
    const today = new Date(2026, 4, 10, 14, 0);
    expect(parseDailyMoodForDate(JSON.stringify({ date: '2026-05-10', mood: 'entspannt' }), today)).toBe('entspannt');
    expect(parseDailyMoodForDate(JSON.stringify({ date: '2026-05-09', mood: 'entspannt' }), today)).toBeNull();
    expect(parseDailyMoodForDate('[]', today)).toBeNull();
    expect(parseDailyMoodForDate('{bad', today)).toBeNull();
  });

  it('parses past dates archive, normalizes fields, and reports JSON syntax errors', () => {
    expect(parsePastDatesArchive(null)).toEqual({ items: [], error: null });
    expect(parsePastDatesArchive('{broken')).toEqual({
      items: [],
      error: 'Fehler beim Laden/Verarbeiten der Daten.',
    });

    const mixed = JSON.stringify([
      { id: 'd1', matchName: 'Sam', date: '2026-05-01', atmosphere: 'Warm', seeAgain: 'yes' },
      { id: 'd2', matchName: 'Kim', date: '2026-05-02', atmosphere: 42, seeAgain: 'invalid' },
      { id: 3, matchName: 'Skip', date: '2026-05-03' },
    ]);
    expect(parsePastDatesArchive(mixed)).toEqual({
      items: [
        { id: 'd1', matchName: 'Sam', date: '2026-05-01', atmosphere: 'Warm', seeAgain: 'yes' },
        { id: 'd2', matchName: 'Kim', date: '2026-05-02', atmosphere: '', seeAgain: null },
      ],
      error: null,
    });
  });

  it('parses admin system events with deterministic default and safe fallbacks', () => {
    const fallbackIso = '2026-05-10T12:00:00.000Z';
    expect(parseAdminSystemEvents(null, fallbackIso)).toEqual([
      { id: '1', type: 'info', message: 'KLAR Admin-Konsole initialisiert', time: fallbackIso },
    ]);
    expect(parseAdminSystemEvents('{bad', fallbackIso)).toEqual([]);

    const mixed = JSON.stringify([
      { id: '', type: 'warn', message: 'Wartung aktiv', time: '2026-05-10T12:05:00.000Z' },
      { type: 'unknown', message: 'Info event' },
      null,
    ]);
    expect(parseAdminSystemEvents(mixed, fallbackIso)).toEqual([
      { id: 'evt-0', type: 'warn', message: 'Wartung aktiv', time: '2026-05-10T12:05:00.000Z' },
      { id: 'evt-1', type: 'info', message: 'Info event', time: fallbackIso },
    ]);
  });

  it('parses date reflections and normalizes optional aiSummary fields', () => {
    expect(parseDateReflections(null)).toEqual([]);
    expect(parseDateReflections('{bad')).toEqual([]);

    const mixed = JSON.stringify([
      {
        id: 'r1',
        date: '10.05.2026',
        matchName: 'Mara',
        rating: 5,
        notes: 'Schöner Spaziergang',
        aiSummary: { moments: ['Viel gelacht', 42], learnings: ['Ehrlich bleiben'] },
      },
      { id: 99, date: '10.05.2026' },
      null,
    ]);
    expect(parseDateReflections(mixed)).toEqual([
      {
        id: 'r1',
        date: '10.05.2026',
        matchName: 'Mara',
        rating: 5,
        notes: 'Schöner Spaziergang',
        positive: undefined,
        negative: undefined,
        learned: undefined,
        insight: undefined,
        valuesMatched: undefined,
        expectationsMet: undefined,
        emotionalTone: undefined,
        aiSummary: { moments: ['Viel gelacht'], learnings: ['Ehrlich bleiben'] },
      },
    ]);
  });

  it('parses daily check-ins and drops incomplete items', () => {
    expect(parseDailyCheckins(null)).toEqual([]);
    expect(parseDailyCheckins('{bad')).toEqual([]);

    const mixed = JSON.stringify([
      { id: 'c1', date: '2026-05-10T10:00:00.000Z', feeling: 'Ruhig', needs: 'Klarheit' },
      { id: 'c2', date: '2026-05-10T10:00:00.000Z', feeling: 'Fehlendes Feld' },
      null,
    ]);
    expect(parseDailyCheckins(mixed)).toEqual([
      { id: 'c1', date: '2026-05-10T10:00:00.000Z', feeling: 'Ruhig', needs: 'Klarheit' },
    ]);
  });

  it('parses quick replies with defaults and syntax error feedback', () => {
    const defaults = ['Hallo!'];
    expect(parseQuickReplies(null, defaults)).toEqual({ replies: ['Hallo!'], error: null });
    expect(parseQuickReplies('["Hi", 123, "Bis später"]', defaults)).toEqual({
      replies: ['Hi', 'Bis später'],
      error: null,
    });
    expect(parseQuickReplies('{broken', defaults)).toEqual({
      replies: ['Hallo!'],
      error: 'Fehler beim Laden/Verarbeiten der Daten.',
    });
  });

  it('parses sentiment history, sorts chronologically, and requires at least 2 valid points', () => {
    expect(parseSentimentHistory(null)).toEqual({ data: [], uiError: null });
    expect(parseSentimentHistory('{broken')).toEqual({
      data: [],
      uiError: 'Fehler beim Laden/Verarbeiten der Daten.',
    });
    expect(parseSentimentHistory(JSON.stringify([{ date: '2026-05-10T10:00:00.000Z', sentiment: 'positive' }]))).toEqual({
      data: [],
      uiError: null,
    });

    const parsed = parseSentimentHistory(JSON.stringify([
      { date: '2026-05-12T10:00:00.000Z', sentiment: 'positive' },
      { date: 'not-a-date', sentiment: 'negative' },
      { date: '2026-05-10T10:00:00.000Z', sentiment: 'negative' },
      { date: '2026-05-11T10:00:00.000Z', sentiment: 'unknown' },
    ]));
    expect(parsed.uiError).toBeNull();
    expect(parsed.data.map(point => point.sentiment)).toEqual(['negative', 'positive']);
    expect(parsed.data.map(point => point.value)).toEqual([1, 3]);
  });

  it('parses dashboard onboarding state without side effects and detects legacy migration', () => {
    const fixedIso = '2026-05-10T12:00:00.000Z';
    expect(parseDashboardOnboardingState(null, null, fixedIso)).toEqual({
      state: null,
      needsLegacyMigration: false,
    });
    expect(parseDashboardOnboardingState(null, 'true', fixedIso)).toEqual({
      state: { version: 2, state: 'completed', completedAt: fixedIso },
      needsLegacyMigration: true,
    });
    expect(
      parseDashboardOnboardingState(
        JSON.stringify({ version: 2, state: 'skipped', skipped: true }),
        null,
        fixedIso,
      ),
    ).toEqual({
      state: { version: 2, state: 'skipped', skipped: true },
      needsLegacyMigration: false,
    });
    expect(
      parseDashboardOnboardingState(
        JSON.stringify({ version: 1, state: 'completed' }),
        'true',
        fixedIso,
      ),
    ).toEqual({
      state: { version: 2, state: 'completed', completedAt: fixedIso },
      needsLegacyMigration: true,
    });
    expect(parseDashboardOnboardingState('{broken', null, fixedIso)).toEqual({
      state: null,
      needsLegacyMigration: false,
    });
  });

  it('parses, filters, and computes weekly dots for dating timeline entries', () => {
    expect(parseTimelineEntries(null)).toEqual([]);
    expect(parseTimelineEntries('{broken')).toEqual([]);

    const entries = parseTimelineEntries(JSON.stringify([
      { id: 1, isoDate: '2026-05-09', date: '09 Mai', name: 'Kaffee mit Sam', mood: 85, learning: 'Authentisch', type: 'Erstes Date' },
      { id: 2, isoDate: '2026-04-20', date: '20 Apr', name: 'Spaziergang mit Kim', mood: 55, learning: 'Ruhig', type: 'Folgedate' },
      { id: 3, isoDate: '2026-03-01', date: '01 Mär', name: 'Dinner mit Alex', mood: 30, learning: 'Grenzen achten', type: 'Kennenlernen' },
      { id: 'invalid', isoDate: '2026-05-09', date: '09 Mai', name: 'Skip', mood: 50 },
    ]));
    expect(entries).toHaveLength(3);

    const now = new Date(2026, 4, 10, 12, 0); // Sunday, May 10 2026
    expect(filterTimelineEntries(entries, 'positive', 'all', now.getTime()).map(e => e.id)).toEqual([1]);
    expect(filterTimelineEntries(entries, 'neutral', 'all', now.getTime()).map(e => e.id)).toEqual([2]);
    expect(filterTimelineEntries(entries, 'reflective', 'all', now.getTime()).map(e => e.id)).toEqual([3]);
    expect(filterTimelineEntries(entries, 'all', '7days', now.getTime()).map(e => e.id)).toEqual([1]);
    expect(filterTimelineEntries(entries, 'all', '1month', now.getTime()).map(e => e.id)).toEqual([1, 2]);

    // May 9 2026 is Saturday (index 5 in Mo..So)
    expect(computeWeeklyActivityDots(entries, now)).toEqual([false, false, false, false, false, true, false]);
  });

  it('parses safe timer state purely and flags expired or malformed entries', () => {
    const now = 1_700_000_000_000;
    expect(parseSafeTimerState(null, now)).toEqual({ timer: null, isExpiredOrCorrupt: false });
    expect(parseSafeTimerState('{broken', now)).toEqual({ timer: null, isExpiredOrCorrupt: true });
    expect(parseSafeTimerState(JSON.stringify({ endTime: now - 1000, type: 'home', person: 'Sam' }), now)).toEqual({
      timer: null,
      isExpiredOrCorrupt: true,
    });
    expect(
      parseSafeTimerState(
        JSON.stringify({ endTime: now + 60_000, type: 'arrival', person: ' Sam ', location: ' Café Mitte ' }),
        now,
      ),
    ).toEqual({
      timer: { endTime: now + 60_000, type: 'arrival', person: 'Sam', location: 'Café Mitte' },
      isExpiredOrCorrupt: false,
    });
  });
});



