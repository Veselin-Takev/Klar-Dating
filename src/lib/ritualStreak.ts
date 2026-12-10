import { getCalendarDayDiff } from './isoWeek';

export interface RitualStreakRecord {
  count: number;
  lastDate: string;
  vacationUntil?: string;
  resumeGraceUntil?: string;
}

export interface RitualStreakDisplayState {
  streak: number;
  isOnVacation: boolean;
  vacationDaysLeft: number;
}

export interface RitualStreakNextResult {
  alreadyCompletedToday: boolean;
  record: RitualStreakRecord;
}

function toLocalStartOfDay(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setHours(0, 0, 0, 0);
  return start;
}

function parseRecord(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/**
 * Pure reader for the current ritual continuity badge state.
 * Resets to 0 when the record is missing, malformed, or expired without vacation/grace.
 */
export function readRitualStreakState(
  raw: string | null,
  now: Date = new Date(),
): RitualStreakDisplayState {
  const data = parseRecord(raw);
  if (!data) {
    return { streak: 0, isOnVacation: false, vacationDaysLeft: 0 };
  }

  const count =
    typeof data.count === 'number' && Number.isFinite(data.count) && data.count > 0
      ? Math.floor(data.count)
      : 0;
  const lastDate =
    typeof data.lastDate === 'string' || typeof data.lastDate === 'number'
      ? new Date(data.lastDate)
      : new Date(NaN);

  const today = toLocalStartOfDay(now);
  const diffDays = Number.isFinite(lastDate.getTime())
    ? getCalendarDayDiff(lastDate, today)
    : Number.POSITIVE_INFINITY;

  let isOnVacation = false;
  let vacationDaysLeft = 0;
  if (typeof data.vacationUntil === 'string' || typeof data.vacationUntil === 'number') {
    const vacDate = new Date(data.vacationUntil);
    if (Number.isFinite(vacDate.getTime())) {
      const vacDiff = getCalendarDayDiff(today, vacDate);
      if (vacDiff >= 0) {
        isOnVacation = true;
        vacationDaysLeft = vacDiff;
      }
    }
  }

  const graceDate =
    typeof data.resumeGraceUntil === 'string' || typeof data.resumeGraceUntil === 'number'
      ? new Date(data.resumeGraceUntil)
      : null;
  const hasValidGrace = Boolean(
    graceDate && Number.isFinite(graceDate.getTime()) && getCalendarDayDiff(today, graceDate) >= 0,
  );

  // Preserve streak on same day, consecutive day, small negative clock skew (-1), active vacation, or resume grace.
  const withinWindow = diffDays >= -1 && diffDays <= 1;
  const streak = count > 0 && (withinWindow || isOnVacation || hasValidGrace) ? count : 0;

  return {
    streak,
    isOnVacation: streak > 0 ? isOnVacation : false,
    vacationDaysLeft: streak > 0 && isOnVacation ? vacationDaysLeft : 0,
  };
}

/**
 * Pure transition when a user completes a dating ritual on `now`.
 * Preserves earned streaks across consecutive days, active vacation pauses,
 * one-day resume grace windows, and small negative clock skew.
 */
export function computeNextRitualStreak(
  raw: string | null,
  now: Date = new Date(),
): RitualStreakNextResult {
  const today = toLocalStartOfDay(now);
  const todayIso = today.toISOString();
  const data = parseRecord(raw);

  if (!data) {
    return {
      alreadyCompletedToday: false,
      record: { count: 1, lastDate: todayIso },
    };
  }

  const prevCount =
    typeof data.count === 'number' && Number.isSafeInteger(data.count) && data.count > 0
      ? data.count
      : 0;

  let vacationUntil: string | undefined;
  if (typeof data.vacationUntil === 'string') {
    const vacDate = new Date(data.vacationUntil);
    if (Number.isFinite(vacDate.getTime()) && getCalendarDayDiff(today, vacDate) >= 0) {
      vacationUntil = data.vacationUntil;
    }
  }

  let hasValidGrace = false;
  if (typeof data.resumeGraceUntil === 'string') {
    const graceDate = new Date(data.resumeGraceUntil);
    hasValidGrace = Number.isFinite(graceDate.getTime()) && getCalendarDayDiff(today, graceDate) >= 0;
  }

  if (typeof data.lastDate === 'string') {
    const lastDate = new Date(data.lastDate);
    if (Number.isFinite(lastDate.getTime())) {
      const diffDays = getCalendarDayDiff(lastDate, today);
      // Same calendar day (or device clock shifted slightly backwards): keep streak intact without double-counting.
      if (diffDays <= 0 && diffDays >= -1) {
        return {
          alreadyCompletedToday: true,
          record: {
            count: Math.max(1, prevCount),
            lastDate: data.lastDate,
            ...(vacationUntil ? { vacationUntil } : {}),
          },
        };
      }
      if (diffDays === 1 || vacationUntil || hasValidGrace) {
        return {
          alreadyCompletedToday: false,
          record: {
            count: prevCount > 0 ? prevCount + 1 : 1,
            lastDate: todayIso,
            ...(vacationUntil ? { vacationUntil } : {}),
          },
        };
      }
    }
  }

  return {
    alreadyCompletedToday: false,
    record: {
      count: 1,
      lastDate: todayIso,
      ...(vacationUntil ? { vacationUntil } : {}),
    },
  };
}

export interface GratitudeEntry {
  id: string;
  text: string;
  date: string;
}

/**
 * Pure parser for persisted gratitude journal entries.
 * Safely drops malformed items and invalid JSON without throwing.
 */
export function parseGratitudeEntries(raw: string | null): GratitudeEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is GratitudeEntry => (
      Boolean(item)
      && typeof item === 'object'
      && typeof (item as Record<string, unknown>).id === 'string'
      && typeof (item as Record<string, unknown>).text === 'string'
      && typeof (item as Record<string, unknown>).date === 'string'
    ));
  } catch {
    return [];
  }
}

