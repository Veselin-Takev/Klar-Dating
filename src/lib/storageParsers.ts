export interface CoachJournalEntry {
  id: string;
  profileId: string;
  partnerName?: string;
  date: string;
  pros: string[];
  cons: string[];
  recap: string;
  preferencesExtracted?: string;
}

export interface PastDateEntry {
  id: string;
  matchName: string;
  date: string;
  atmosphere: string;
  seeAgain: 'yes' | 'no' | 'maybe' | null;
}

export interface AdminSystemEvent {
  id: string;
  type: 'info' | 'warn' | 'error';
  message: string;
  time: string;
}

export function toLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isCoachJournalEntry(value: unknown): value is CoachJournalEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.id === 'string'
    && typeof entry.profileId === 'string'
    && typeof entry.date === 'string'
    && Array.isArray(entry.pros) && entry.pros.every(item => typeof item === 'string')
    && Array.isArray(entry.cons) && entry.cons.every(item => typeof item === 'string')
    && typeof entry.recap === 'string'
    && (typeof entry.partnerName === 'undefined' || typeof entry.partnerName === 'string')
    && (typeof entry.preferencesExtracted === 'undefined' || typeof entry.preferencesExtracted === 'string');
}

export function parseCoachJournalEntries(raw: string | null): CoachJournalEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isCoachJournalEntry) : [];
  } catch {
    return [];
  }
}

export function parseStringList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function parseDailyMoodForDate(raw: string | null, now = new Date()): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    return value.date === toLocalDateKey(now) && typeof value.mood === 'string' ? value.mood : null;
  } catch {
    return null;
  }
}

export function parsePastDatesArchive(raw: string | null): { items: PastDateEntry[]; error: string | null } {
  if (!raw) return { items: [], error: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { items: [], error: null };
    const items = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .filter(item => typeof item.id === 'string' && typeof item.matchName === 'string' && typeof item.date === 'string')
      .map((item): PastDateEntry => ({
        id: item.id as string,
        matchName: item.matchName as string,
        date: item.date as string,
        atmosphere: typeof item.atmosphere === 'string' ? item.atmosphere : '',
        seeAgain: item.seeAgain === 'yes' || item.seeAgain === 'no' || item.seeAgain === 'maybe' ? item.seeAgain : null,
      }));
    return { items, error: null };
  } catch {
    return { items: [], error: 'Fehler beim Laden/Verarbeiten der Daten.' };
  }
}

export function parseAdminSystemEvents(raw: string | null, fallbackIsoTime = new Date().toISOString()): AdminSystemEvent[] {
  if (!raw) {
    return [
      { id: '1', type: 'info', message: 'KLAR Admin-Konsole initialisiert', time: fallbackIsoTime },
    ];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map((item, idx): AdminSystemEvent => ({
        id: typeof item.id === 'string' && item.id ? item.id : `evt-${idx}`,
        type: item.type === 'warn' || item.type === 'error' ? item.type : 'info',
        message: typeof item.message === 'string' ? item.message : '',
        time: typeof item.time === 'string' ? item.time : fallbackIsoTime,
      }));
  } catch {
    return [];
  }
}

export const DATE_REFLECTIONS_UPDATED_EVENT = 'klar:date-reflections-updated';

export interface DateReflectionRecord {
  id: string;
  date: string;
  notes?: string;
  positive?: string;
  negative?: string;
  learned?: string;
  insight?: string;
  matchName?: string;
  rating?: number;
  valuesMatched?: string;
  expectationsMet?: string;
  emotionalTone?: string;
  aiSummary?: {
    moments: string[];
    learnings: string[];
  };
}

export function parseDateReflections(raw: string | null): DateReflectionRecord[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .filter(item => typeof item.id === 'string' && typeof item.date === 'string')
      .map((item): DateReflectionRecord => {
        const summaryRaw = item.aiSummary && typeof item.aiSummary === 'object' && !Array.isArray(item.aiSummary)
          ? (item.aiSummary as Record<string, unknown>)
          : null;
        const aiSummary = summaryRaw
          ? {
              moments: Array.isArray(summaryRaw.moments) ? summaryRaw.moments.filter((m): m is string => typeof m === 'string') : [],
              learnings: Array.isArray(summaryRaw.learnings) ? summaryRaw.learnings.filter((l): l is string => typeof l === 'string') : [],
            }
          : undefined;
        return {
          id: item.id as string,
          date: item.date as string,
          notes: typeof item.notes === 'string' ? item.notes : undefined,
          positive: typeof item.positive === 'string' ? item.positive : undefined,
          negative: typeof item.negative === 'string' ? item.negative : undefined,
          learned: typeof item.learned === 'string' ? item.learned : undefined,
          insight: typeof item.insight === 'string' ? item.insight : undefined,
          matchName: typeof item.matchName === 'string' ? item.matchName : undefined,
          rating: typeof item.rating === 'number' && Number.isFinite(item.rating) ? item.rating : undefined,
          valuesMatched: typeof item.valuesMatched === 'string' ? item.valuesMatched : undefined,
          expectationsMet: typeof item.expectationsMet === 'string' ? item.expectationsMet : undefined,
          emotionalTone: typeof item.emotionalTone === 'string' ? item.emotionalTone : undefined,
          aiSummary,
        };
      });
  } catch {
    return [];
  }
}

export interface DailyCheckinEntry {
  id: string;
  date: string;
  feeling: string;
  needs: string;
}

export function parseDailyCheckins(raw: string | null): DailyCheckinEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is DailyCheckinEntry =>
      Boolean(item)
      && typeof item === 'object'
      && !Array.isArray(item)
      && typeof (item as Record<string, unknown>).id === 'string'
      && typeof (item as Record<string, unknown>).date === 'string'
      && typeof (item as Record<string, unknown>).feeling === 'string'
      && typeof (item as Record<string, unknown>).needs === 'string'
    );
  } catch {
    return [];
  }
}

export function parseQuickReplies(
  raw: string | null,
  defaults: readonly string[],
): { replies: string[]; error: string | null } {
  if (!raw) return { replies: [...defaults], error: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        replies: parsed.filter((item): item is string => typeof item === 'string'),
        error: null,
      };
    }
    return { replies: [...defaults], error: null };
  } catch {
    return { replies: [...defaults], error: 'Fehler beim Laden/Verarbeiten der Daten.' };
  }
}

export type SentimentLevel = 'positive' | 'neutral' | 'negative';

export interface SentimentChartPoint {
  name: string;
  value: number;
  sentiment: SentimentLevel;
  rawDate: Date;
}

const SENTIMENT_VALUE_MAP: Record<SentimentLevel, number> = {
  positive: 3,
  neutral: 2,
  negative: 1,
};

export function parseSentimentHistory(
  raw: string | null,
): { data: SentimentChartPoint[]; uiError: string | null } {
  if (!raw) return { data: [], uiError: null };

  let records: Array<{ sentiment: SentimentLevel; date: string }> = [];
  try {
    const parsed: unknown = JSON.parse(raw);
    records = Array.isArray(parsed)
      ? parsed.filter((item): item is { sentiment: SentimentLevel; date: string } => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
          const value = item as Record<string, unknown>;
          return (
            typeof value.date === 'string' &&
            (value.sentiment === 'positive' || value.sentiment === 'neutral' || value.sentiment === 'negative')
          );
        })
      : [];
  } catch {
    return { data: [], uiError: 'Fehler beim Laden/Verarbeiten der Daten.' };
  }

  const formatted: SentimentChartPoint[] = [];
  for (const item of records) {
    const dateObj = new Date(item.date);
    if (!Number.isFinite(dateObj.getTime())) continue;
    formatted.push({
      name: dateObj.toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }),
      value: SENTIMENT_VALUE_MAP[item.sentiment],
      sentiment: item.sentiment,
      rawDate: dateObj,
    });
  }

  if (formatted.length < 2) return { data: [], uiError: null };
  formatted.sort((a, b) => a.rawDate.getTime() - b.rawDate.getTime());
  return { data: formatted, uiError: null };
}

export const DASHBOARD_ONBOARDING_VERSION = 2;

export interface DashboardOnboardingState {
  version: number;
  state: 'in_progress' | 'completed' | 'skipped';
  completedAt?: string;
  skipped?: boolean;
}

export function parseDashboardOnboardingState(
  raw: string | null,
  legacySeen: string | null,
  nowIso = new Date().toISOString(),
): { state: DashboardOnboardingState | null; needsLegacyMigration: boolean } {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (
          record.version === DASHBOARD_ONBOARDING_VERSION &&
          (record.state === 'in_progress' || record.state === 'completed' || record.state === 'skipped')
        ) {
          return {
            state: {
              version: DASHBOARD_ONBOARDING_VERSION,
              state: record.state,
              ...(typeof record.completedAt === 'string' ? { completedAt: record.completedAt } : {}),
              ...(typeof record.skipped === 'boolean' ? { skipped: record.skipped } : {}),
            },
            needsLegacyMigration: false,
          };
        }
      }
    } catch {
      // Fall through to legacy migration check
    }
  }

  if (legacySeen === 'true') {
    return {
      state: {
        version: DASHBOARD_ONBOARDING_VERSION,
        state: 'completed',
        completedAt: nowIso,
      },
      needsLegacyMigration: true,
    };
  }

  return { state: null, needsLegacyMigration: false };
}

export interface TimelineDateEntry {
  id: number;
  isoDate: string;
  date: string;
  name: string;
  mood: number;
  learning: string;
  type: string;
}

export function parseTimelineEntries(raw: string | null): TimelineDateEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .flatMap((rec): TimelineDateEntry[] => {
        const id = typeof rec.id === 'number' && Number.isFinite(rec.id) ? rec.id : null;
        const isoDate = typeof rec.isoDate === 'string' && rec.isoDate.trim() ? rec.isoDate.trim() : null;
        const date = typeof rec.date === 'string' && rec.date.trim() ? rec.date.trim() : null;
        const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : null;
        const moodRaw = typeof rec.mood === 'number' && Number.isFinite(rec.mood) ? rec.mood : null;
        if (id === null || !isoDate || !date || !name || moodRaw === null) return [];
        return [{
          id,
          isoDate,
          date,
          name,
          mood: Math.min(100, Math.max(0, Math.round(moodRaw))),
          learning: typeof rec.learning === 'string' ? rec.learning : '',
          type: typeof rec.type === 'string' && rec.type.trim() ? rec.type.trim() : 'Erstes Date',
        }];
      });
  } catch {
    return [];
  }
}

export function filterTimelineEntries(
  entries: readonly TimelineDateEntry[],
  moodFilter: 'all' | 'positive' | 'neutral' | 'reflective',
  timeFilter: 'all' | '7days' | '1month',
  nowMs = Date.now(),
): TimelineDateEntry[] {
  const cutoffMs =
    timeFilter === '7days'
      ? nowMs - 7 * 24 * 60 * 60 * 1000
      : timeFilter === '1month'
        ? nowMs - 30 * 24 * 60 * 60 * 1000
        : null;

  return entries.filter((entry) => {
    if (moodFilter === 'positive' && entry.mood < 75) return false;
    if (moodFilter === 'neutral' && (entry.mood < 40 || entry.mood >= 75)) return false;
    if (moodFilter === 'reflective' && entry.mood >= 40) return false;

    if (cutoffMs !== null) {
      const parsed = new Date(`${entry.isoDate}T12:00:00`).getTime();
      if (!Number.isFinite(parsed) || parsed < cutoffMs) return false;
    }
    return true;
  });
}

export function computeWeeklyActivityDots(
  entries: readonly TimelineDateEntry[],
  now = new Date(),
): boolean[] {
  const active = [false, false, false, false, false, false, false];
  const dayOfWeek = (now.getDay() + 6) % 7; // 0 = Monday .. 6 = Sunday
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
  const mondayMs = monday.getTime();
  const nextMondayMs = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7).getTime();

  for (const entry of entries) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.isoDate);
    if (!match) continue;
    const entryLocal = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const ts = entryLocal.getTime();
    if (ts >= mondayMs && ts < nextMondayMs) {
      const idx = (entryLocal.getDay() + 6) % 7;
      active[idx] = true;
    }
  }
  return active;
}

export interface SafeTimerState {
  endTime: number;
  type: 'arrival' | 'home';
  person: string;
  location?: string;
}

export function parseSafeTimerState(
  raw: string | null,
  nowMs = Date.now(),
): { timer: SafeTimerState | null; isExpiredOrCorrupt: boolean } {
  if (!raw) return { timer: null, isExpiredOrCorrupt: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const value = parsed as Record<string, unknown>;
      if (
        typeof value.endTime === 'number' &&
        Number.isFinite(value.endTime) &&
        (value.type === 'arrival' || value.type === 'home') &&
        typeof value.person === 'string' &&
        value.person.trim().length > 0
      ) {
        if (value.endTime > nowMs) {
          const savedLocation = typeof value.location === 'string' && value.location.trim()
            ? value.location.trim()
            : undefined;
          return {
            timer: {
              endTime: value.endTime,
              type: value.type,
              person: value.person.trim(),
              ...(savedLocation ? { location: savedLocation } : {}),
            },
            isExpiredOrCorrupt: false,
          };
        }
      }
    }
    return { timer: null, isExpiredOrCorrupt: true };
  } catch {
    return { timer: null, isExpiredOrCorrupt: true };
  }
}



