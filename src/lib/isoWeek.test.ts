import { describe, expect, it } from 'vitest';
import { getCalendarDayDiff, getIsoWeekId, getPreviousIsoWeekId } from './isoWeek';

describe('getIsoWeekId', () => {
  it('stays constant Monday through Sunday and advances only on Monday', () => {
    // 2026-01-05 is Monday, 2026-01-11 is Sunday (ISO week 2026-W02)
    expect(getIsoWeekId(new Date(2026, 0, 5))).toBe('2026-W02');
    expect(getIsoWeekId(new Date(2026, 0, 10))).toBe('2026-W02');
    expect(getIsoWeekId(new Date(2026, 0, 11))).toBe('2026-W02');
    expect(getIsoWeekId(new Date(2026, 0, 12))).toBe('2026-W03');
  });

  it('never jumps backwards across an entire calendar year', () => {
    let prev = getIsoWeekId(new Date(2026, 0, 1));
    for (let day = 2; day <= 365; day += 1) {
      const current = getIsoWeekId(new Date(2026, 0, day));
      expect(current >= prev).toBe(true);
      prev = current;
    }
  });

  it('handles ISO year boundary correctly', () => {
    // 2025-12-29 (Mon) through 2026-01-04 (Sun) all belong to 2026-W01
    expect(getIsoWeekId(new Date(2025, 11, 29))).toBe('2026-W01');
    expect(getIsoWeekId(new Date(2026, 0, 1))).toBe('2026-W01');
    expect(getIsoWeekId(new Date(2026, 0, 4))).toBe('2026-W01');
  });
});

describe('getPreviousIsoWeekId', () => {
  it('returns the immediately preceding ISO week including year and DST boundaries', () => {
    expect(getPreviousIsoWeekId(new Date(2026, 0, 12))).toBe('2026-W02');
    expect(getPreviousIsoWeekId(new Date(2026, 0, 18))).toBe('2026-W02');
    expect(getPreviousIsoWeekId(new Date(2026, 0, 1))).toBe('2025-W52');
    expect(getPreviousIsoWeekId(new Date(2025, 11, 29))).toBe('2025-W52');
    expect(getPreviousIsoWeekId(new Date(2026, 2, 30))).toBe('2026-W13');
    expect(getPreviousIsoWeekId(new Date(2026, 9, 26))).toBe('2026-W43');
  });
});


describe('getCalendarDayDiff', () => {
  it('computes exact calendar day differences across DST spring and autumn transitions', () => {
    expect(getCalendarDayDiff(new Date(2026, 2, 29), new Date(2026, 2, 30))).toBe(1);
    expect(getCalendarDayDiff(new Date(2026, 9, 25), new Date(2026, 9, 26))).toBe(1);
    expect(getCalendarDayDiff(new Date(2026, 9, 25, 23, 59), new Date(2026, 9, 26, 0, 1))).toBe(1);
    expect(getCalendarDayDiff(new Date(2026, 9, 25), new Date(2026, 10, 1))).toBe(7);
  });

  it('returns zero for same calendar day and preserves sign for reversed dates', () => {
    expect(getCalendarDayDiff(new Date(2026, 5, 10, 8, 0), new Date(2026, 5, 10, 22, 30))).toBe(0);
    expect(getCalendarDayDiff(new Date(2026, 0, 1), new Date(2025, 11, 31))).toBe(-1);
  });
});
