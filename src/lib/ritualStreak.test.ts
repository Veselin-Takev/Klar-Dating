import { describe, expect, it } from 'vitest';
import {
  computeNextRitualStreak,
  parseGratitudeEntries,
  readRitualStreakState,
} from './ritualStreak';

describe('ritualStreak pure logic', () => {
  it('returns zeroed state when storage is empty or non-object', () => {
    expect(readRitualStreakState(null, new Date(2026, 4, 10))).toEqual({
      streak: 0,
      isOnVacation: false,
      vacationDaysLeft: 0,
    });
    expect(readRitualStreakState('[]', new Date(2026, 4, 10))).toEqual({
      streak: 0,
      isOnVacation: false,
      vacationDaysLeft: 0,
    });
  });

  it('increments streak on consecutive calendar day and avoids double-counting same day', () => {
    const day1 = new Date(2026, 4, 10, 9, 0);
    const first = computeNextRitualStreak(null, day1);
    expect(first.alreadyCompletedToday).toBe(false);
    expect(first.record.count).toBe(1);

    const sameDayLater = computeNextRitualStreak(JSON.stringify(first.record), new Date(2026, 4, 10, 22, 30));
    expect(sameDayLater.alreadyCompletedToday).toBe(true);
    expect(sameDayLater.record.count).toBe(1);

    const day2 = computeNextRitualStreak(JSON.stringify(first.record), new Date(2026, 4, 11, 8, 0));
    expect(day2.alreadyCompletedToday).toBe(false);
    expect(day2.record.count).toBe(2);
  });

  it('preserves streak instead of wiping it on minor negative clock skew (-1 day)', () => {
    const saved = JSON.stringify({
      count: 4,
      lastDate: new Date(2026, 4, 11).toISOString(),
    });
    const display = readRitualStreakState(saved, new Date(2026, 4, 10));
    expect(display.streak).toBe(4);

    const next = computeNextRitualStreak(saved, new Date(2026, 4, 10));
    expect(next.alreadyCompletedToday).toBe(true);
    expect(next.record.count).toBe(4);
  });

  it('resets streak when a full day is skipped without vacation or resume grace', () => {
    const saved = JSON.stringify({
      count: 6,
      lastDate: new Date(2026, 4, 10).toISOString(),
    });
    const display = readRitualStreakState(saved, new Date(2026, 4, 12));
    expect(display.streak).toBe(0);

    const next = computeNextRitualStreak(saved, new Date(2026, 4, 12));
    expect(next.alreadyCompletedToday).toBe(false);
    expect(next.record.count).toBe(1);
  });

  it('preserves streak across active vacation pause and one-day resume grace window', () => {
    const paused = JSON.stringify({
      count: 5,
      lastDate: new Date(2026, 4, 1).toISOString(),
      vacationUntil: new Date(2026, 4, 8).toISOString(),
    });
    expect(readRitualStreakState(paused, new Date(2026, 4, 5))).toEqual({
      streak: 5,
      isOnVacation: true,
      vacationDaysLeft: 3,
    });

    const resumed = JSON.stringify({
      count: 5,
      lastDate: new Date(2026, 4, 1).toISOString(),
      resumeGraceUntil: new Date(2026, 4, 6).toISOString(),
    });
    expect(readRitualStreakState(resumed, new Date(2026, 4, 6)).streak).toBe(5);
    expect(computeNextRitualStreak(resumed, new Date(2026, 4, 6)).record.count).toBe(6);
    expect(readRitualStreakState(resumed, new Date(2026, 4, 7)).streak).toBe(0);
  });

  it('parses gratitude entries safely and filters malformed records', () => {
    expect(parseGratitudeEntries(null)).toEqual([]);
    expect(parseGratitudeEntries('')).toEqual([]);
    expect(parseGratitudeEntries('{invalid json')).toEqual([]);
    expect(parseGratitudeEntries('{"id":"1"}')).toEqual([]);

    const mixed = JSON.stringify([
      { id: '1', date: '10.05.2026', text: 'Gutes Gespräch gehabt' },
      { id: 2, date: '10.05.2026', text: 'Falsche ID' },
      { id: '3', date: '10.05.2026' },
      null,
      'text',
      { id: '4', date: '11.05.2026', text: 'Ruhiger Spaziergang' },
    ]);
    expect(parseGratitudeEntries(mixed)).toEqual([
      { id: '1', date: '10.05.2026', text: 'Gutes Gespräch gehabt' },
      { id: '4', date: '11.05.2026', text: 'Ruhiger Spaziergang' },
    ]);
  });
});
