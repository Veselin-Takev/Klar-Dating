import { authFetch } from './authFetch';
import { auth } from './firebase';
import { createScopedRequestCache } from './requestCache';

export interface ServerPlannedDate {
  id: string;
  connectionUid?: string;
  connectionName: string;
  title: string;
  description: string;
  city: string;
  region?: string;
  vibe?: 'Casual' | 'Romantic' | 'Adventure';
  startsAt: string;
  remindMe: boolean;
  reminderAt?: string | null;
  date: string;
  matchName: string;
  idea: string;
}

export interface ServerAvailability { id: string; startsAt: string; date: string; }

function getCurrentAuthScope(): string {
  return auth.currentUser?.uid ?? '__anonymous__';
}

async function parseJsonObject(response: Response): Promise<Record<string, unknown>> {
  try {
    const text = await response.text();
    if (!text) return {};
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const datePlansCache = createScopedRequestCache<ServerPlannedDate[]>(
  async () => {
    const response = await authFetch('/api/date-plans');
    const data = await parseJsonObject(response);
    if (!response.ok || !Array.isArray(data.plans)) {
      throw new Error(typeof data.error === 'string' && data.error ? data.error : 'Date-Kalender nicht verfügbar.');
    }
    return data.plans as ServerPlannedDate[];
  },
  getCurrentAuthScope,
);

const dateAvailabilityCache = createScopedRequestCache<ServerAvailability[]>(
  async () => {
    const response = await authFetch('/api/date-availability');
    const data = await parseJsonObject(response);
    if (!response.ok || !Array.isArray(data.availability)) {
      throw new Error(typeof data.error === 'string' && data.error ? data.error : 'Verfügbarkeiten nicht verfügbar.');
    }
    return data.availability as ServerAvailability[];
  },
  getCurrentAuthScope,
);

export function fetchDatePlans(forceRefresh = false): Promise<ServerPlannedDate[]> {
  return datePlansCache.get(forceRefresh);
}

export function fetchDateAvailability(forceRefresh = false): Promise<ServerAvailability[]> {
  return dateAvailabilityCache.get(forceRefresh);
}

export const DATE_PLANS_CHANGED_EVENT = 'klar_date_plans_changed';

export function invalidateDatePlansCache(): void {
  datePlansCache.invalidate();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DATE_PLANS_CHANGED_EVENT));
  }
}

export function invalidateDateAvailabilityCache(): void {
  dateAvailabilityCache.invalidate();
}

