/**
 * Computes the Monday-based ISO 8601 week identifier (`YYYY-Www`) for a local date.
 * Monotonically advances on Mondays without jumping backwards on Sundays or year boundaries.
 */
export function getIsoWeekId(date: Date = new Date()): string {
  const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utcDate.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utcDate.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${utcDate.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Computes the ISO 8601 week identifier for the calendar week immediately preceding `date`.
 * Uses local calendar subtraction so DST transitions and ISO year boundaries stay exact.
 */
export function getPreviousIsoWeekId(date: Date = new Date()): string {
  return getIsoWeekId(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7));
}

/**
 * Computes the signed whole-day calendar difference (`to - from`) in local dates,
 * immune to 23-hour and 25-hour daylight saving time transitions.
 */
export function getCalendarDayDiff(from: Date, to: Date): number {
  const fromUtc = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUtc = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toUtc - fromUtc) / 86_400_000);
}
