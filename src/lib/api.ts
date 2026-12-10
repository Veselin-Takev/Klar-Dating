import { auth } from './firebase';
import { melde } from "../lib/fehler";
import { sollWiederholen } from "./wiederholung";

function safeRequestPath(input: RequestInfo | URL): string {
  try {
    const raw = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : typeof Request !== 'undefined' && input instanceof Request
          ? input.url
          : '';
    if (!raw) return '/request';
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://klar.invalid';
    const pathname = new URL(raw, base).pathname;
    if (pathname === '/api/profile-media/self') return pathname;
    if (/^\/api\/profile-media\/[^/]+\/[^/]+$/.test(pathname)) return '/api/profile-media/:uid/:mediaRef';
    return pathname.slice(0, 180) || '/';
  } catch {
    return '/request';
  }
}

export async function getAuthToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}


const CACHE_EXPIRY_MS = 15 * 60 * 1000;
const MAX_MEMORY_CACHE_ENTRIES = 50;

type ApiMemoryCacheEntry = {
  timestamp: number;
  data: unknown;
};

// Personalized API responses must never be persisted in web storage. The
// cache is process-local and namespaced by the authenticated Firebase UID so
// an account switch in the same browser cannot reuse another account's result.
const apiMemoryCache = new Map<string, ApiMemoryCacheEntry>();

async function hashRequestBody(body: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(body);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic fallback for constrained test/runtime environments.
  let hash = 2166136261;
  for (let i = 0; i < body.length; i += 1) {
    hash ^= body.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function cacheKeyFor(uid: string, resource: RequestInfo, body: string): Promise<string> {
  return `${uid}:${safeRequestPath(resource)}:${await hashRequestBody(body)}`;
}

function memoryCacheGet(key: string): unknown | undefined {
  const entry = apiMemoryCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.timestamp >= CACHE_EXPIRY_MS) {
    apiMemoryCache.delete(key);
    return undefined;
  }
  return entry.data;
}

export function clearApiMemoryCache(): void {
  apiMemoryCache.clear();
}

function memoryCacheSet(key: string, data: unknown): void {
  apiMemoryCache.delete(key);
  apiMemoryCache.set(key, { timestamp: Date.now(), data });
  while (apiMemoryCache.size > MAX_MEMORY_CACHE_ENTRIES) {
    const oldest = apiMemoryCache.keys().next().value;
    if (typeof oldest !== 'string') break;
    apiMemoryCache.delete(oldest);
  }
}

export async function fetchWithCache(resource: RequestInfo, options: RequestInit & { timeout?: number } = {}) {
  // Personalized POST responses are cached only in memory and only for the
  // currently authenticated Firebase user. This avoids cross-account reuse
  // and prevents profile/journal/AI data from surviving a browser restart.
  if (options.method === 'POST' && options.body && typeof options.body === 'string') {
    const uid = auth.currentUser?.uid;
    if (!uid) return fetchWithTimeout(resource, options);

    const cacheKey = await cacheKeyFor(uid, resource, options.body);
    const cached = memoryCacheGet(cacheKey);
    if (cached !== undefined) {
      return new Response(JSON.stringify(cached), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const response = await fetchWithTimeout(resource, options);
    if (response.ok) {
      response.clone().json().then((data: unknown) => {
        // The response may finish after logout/account switch. The key remains
        // bound to the originating UID, so another account cannot consume it.
        memoryCacheSet(cacheKey, data);
      }).catch(() => {});
    }
    return response;
  }
  return fetchWithTimeout(resource, options);
}

async function parseJsonSafe(response: Response): Promise<Record<string, unknown>> {
  try {
    const text = await response.text();
    if (!text) return {};
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function readApiErrorMessage(response: Response, fallback = 'Fehler bei der KI-Verarbeitung.'): Promise<string> {
  const data = await parseJsonSafe(response);
  return typeof data.error === 'string' && data.error.trim() ? data.error : fallback;
}

export async function fetchWithTimeout(resource: RequestInfo, options: RequestInit & { timeout?: number, retries?: number } = {}): Promise<Response> {
  const { timeout = 60000, retries = 2, ...fetchInit } = options;
  let attempt = 0;

  while (attempt <= retries) {
    const token = await getAuthToken();
    const headers = new Headers(fetchInit.headers || {});
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);

    try {
      if (attempt > 0) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('klar_api_retry_start'));
        }
      }

      const response = await fetch(resource, {
        ...fetchInit,
        headers,
        signal: controller.signal
      });
      clearTimeout(id);

      if (attempt > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('klar_api_retry_end'));
      }

      if (!response.ok && attempt < retries) {
         // BEFUND 13.08.2026: Hier stand `response.status >= 500` als einzige
         // Bedingung. Damit wurde ein 503 aus `kiPolitik.ts` — also ein
         // erschoepftes KI-Kontingent, das der Server bereits selbst
         // wiederholt hatte — noch zweimal nachgefragt. Aus einem Ausfall
         // wurden drei Anfragen. Siehe `src/lib/wiederholung.ts`.
         //
         // Der Koerper wird auf einer KOPIE gelesen: `response` geht gleich
         // an den Aufrufer, und ein einmal gelesener Koerper laesst sich
         // nicht erneut lesen.
         let koerper: unknown = null;
         try {
           koerper = await response.clone().json();
         } catch {
           // Kein JSON: dann auch kein `code`, also gilt die 5xx-Regel.
           koerper = null;
         }
         if (sollWiederholen(response.status, koerper)) {
           throw new Error(`Server error: ${response.status}`);
         }
      }

      return response;
    } catch (error: unknown) {
      clearTimeout(id);

      if (attempt >= retries) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('klar_api_retry_end'));
          window.dispatchEvent(new CustomEvent('klar_api_error', {
            detail: { message: error instanceof Error && error.name === 'AbortError' ? 'Zeitüberschreitung' : 'Netzwerkfehler', route: safeRequestPath(resource) }
          }));
        }

        if (error instanceof Error && error.name === 'AbortError') {
          throw new Error('Zeitüberschreitung bei der Server-Anfrage. Bitte versuche es später nochmal.');
        }
        throw new Error('Netzwerkfehler bei der Server-Anfrage.');
      }

      // Wait before retrying (exponential backoff)
      await new Promise(res => setTimeout(res, Math.pow(2, attempt) * 1000));
      attempt++;
    } finally {
      clearTimeout(id);
    }
  }

  throw new Error("Unreachable");
}

export async function askAICoach(prompt: string, context?: string): Promise<string> {
  const response = await fetchWithTimeout('/api/ai-coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, context }),
    retries: 0,
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return typeof data.text === 'string' ? data.text : '';
}

export async function askAICoachStructured(prompt: string, context?: string): Promise<{ text: string, preferences?: string }> {
  const response = await fetchWithTimeout('/api/ai-coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, context }),
    retries: 0,
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    text: typeof data.text === 'string' ? data.text : '',
    preferences: typeof data.preferences === 'string' ? data.preferences : undefined,
  };
}

export async function fetchDateIdeas(interests: string): Promise<{title: string, description: string}[]> {
  const response = await fetchWithCache('/api/date-ideas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ interests }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return Array.isArray(data.ideas) ? (data.ideas as { title: string; description: string }[]) : [];
}

export async function fetchProfileSummary(userInterests: string[], profileName: string, profileInterests: string[], profileBio: string): Promise<string> {
  const response = await fetchWithCache('/api/profile-summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userInterests,
      profileName,
      profileInterests,
      profileBio
    }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return typeof data.summary === 'string' ? data.summary : '';
}

export async function parseProfileImport(textData: string): Promise<{ bio: string, interests: string[] }> {
  const response = await fetchWithCache('/api/parse-profile-import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ textData }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    bio: typeof data.bio === 'string' ? data.bio : '',
    interests: Array.isArray(data.interests) ? data.interests.filter((item): item is string => typeof item === 'string') : [],
  };
}

export async function optimizeProfileApi(bio: string, interests: string[]): Promise<{ optimizedBio: string, suggestedInterests: string[] }> {
  const response = await fetchWithCache('/api/optimize-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bio, interests }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    optimizedBio: typeof data.optimizedBio === 'string' ? data.optimizedBio : '',
    suggestedInterests: Array.isArray(data.suggestedInterests)
      ? data.suggestedInterests.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

export async function fetchDateChecklist(interests: string[]): Promise<{category: "Praktisches" | "Outfit & Styling" | "Mindset" | "Gesprächsthemen", text: string}[]> {
  const response = await fetchWithCache('/api/date-checklist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ interests }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return Array.isArray(data.items)
    ? (data.items as { category: "Praktisches" | "Outfit & Styling" | "Mindset" | "Gesprächsthemen"; text: string }[])
    : [];
}

export async function fetchDateArchiveAnalysis(reflections: unknown[]): Promise<{patterns: string[], learning: string}> {
  const response = await fetchWithCache('/api/date-archive-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reflections }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    patterns: Array.isArray(data.patterns) ? data.patterns.filter((item): item is string => typeof item === 'string') : [],
    learning: typeof data.learning === 'string' ? data.learning : '',
  };
}

export async function fetchDatingSuccessScore(reflections: unknown[]): Promise<{scores: {category: string, score: number}[], insight: string, trend?: {name: string, score: number}[]}> {
  const response = await fetchWithCache('/api/dating-success-score', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reflections }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    scores: Array.isArray(data.scores) ? (data.scores as { category: string; score: number }[]) : [],
    insight: typeof data.insight === 'string' ? data.insight : '',
    trend: Array.isArray(data.trend) ? (data.trend as { name: string; score: number }[]) : [],
  };
}

export async function fetchCompatibilityRadar(userInterests: string[], verbindungen: unknown[]): Promise<{subject: string, A: number}[]> {
  const response = await fetchWithCache('/api/compatibility-radar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userInterests, verbindungen }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return Array.isArray(data.data) ? (data.data as { subject: string; A: number }[]) : [];
}

export async function fetchMatchContextAnalysis(reflections: unknown[]): Promise<{topics: {name: string, reason: string, score: number}[]}> {
  const response = await fetchWithCache('/api/verbindung-context-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reflections }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    topics: Array.isArray(data.topics) ? (data.topics as { name: string; reason: string; score: number }[]) : [],
  };
}

export async function fetchSmartVibeMap(reflections: unknown[]): Promise<{locations: {name: string, vibe: string, reason: string}[]}> {
  const response = await fetchWithCache('/api/smart-vibe-map', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reflections }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    locations: Array.isArray(data.locations) ? (data.locations as { name: string; vibe: string; reason: string }[]) : [],
  };
}

export async function fetchIcebreaker(userInterests: string[], verbindungContext: unknown): Promise<{icebreaker: string, reasoning: string}> {
  const response = await fetchWithCache('/api/icebreaker', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userInterests, verbindungContext }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    icebreaker: typeof data.icebreaker === 'string' ? data.icebreaker : '',
    reasoning: typeof data.reasoning === 'string' ? data.reasoning : '',
  };
}

export async function fetchSmartDatePlanner(weather: string, availability: string, verbindungContext: unknown, location?: string | null): Promise<{suggestions: {title: string, description: string, type: string}[]}> {
  const response = await fetchWithCache('/api/smart-date-planner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weather, availability, verbindungContext, location }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    suggestions: Array.isArray(data.suggestions) ? (data.suggestions as { title: string; description: string; type: string }[]) : [],
  };
}

export async function fetchCityTrendRadar(location?: string | null): Promise<{trends: {name: string, description: string, vibe: string}[]}> {
  const response = await fetchWithCache('/api/city-trend-radar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ location }),
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  return {
    trends: Array.isArray(data.trends) ? (data.trends as { name: string; description: string; vibe: string }[]) : [],
  };
}

export async function fetchDateSummary(reflection: unknown): Promise<{moments: string[], learnings: string[]}> {
  const response = await fetchWithCache('/api/date-summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reflection }),
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }
  const data = await parseJsonSafe(response);
  return {
    moments: Array.isArray(data.moments) ? data.moments.filter((item): item is string => typeof item === 'string') : [],
    learnings: Array.isArray(data.learnings) ? data.learnings.filter((item): item is string => typeof item === 'string') : [],
  };
}

export async function fetchReflectionQuestions(rating: number, verbindungName: string): Promise<string[]> {
  const response = await fetchWithCache('/api/reflection-questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating, verbindungName }),
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }
  const data = await parseJsonSafe(response);
  return Array.isArray(data.questions) ? data.questions.filter((item): item is string => typeof item === 'string') : [];
}

export async function verifyPhoto(photoUrl: string) {
  const res = await fetchWithTimeout("/api/verify-photo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ photoUrl }),
    retries: 0,
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, "Failed to verify photo"));
  return await parseJsonSafe(res);
}

export async function subscribeKlarPlus() {
  const res = await fetchWithTimeout("/api/subscribe-klar-plus", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    retries: 0,
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, "Failed to subscribe"));
  return await parseJsonSafe(res);
}

// High-level wrapper for fetch that automatically records request duration
// and reports latency metrics (P95/P99) to Sentry without altering request data.
export async function monitoredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const startTime = performance.now();
  try {
    const response = await fetch(input, init);
    const duration = performance.now() - startTime;

    // In a real scenario with Sentry installed, this would be:
    // Telemetry must not receive bearer URLs, query strings or object paths.
    // For now, we mock the Sentry reporting metric logic:
    if (duration > 500) {
      console.debug(`[Latency Alert] Request ${safeRequestPath(input)} took ${Math.round(duration)}ms`);
    }

    return response;
  } catch (error) {
    const duration = performance.now() - startTime;
    // Do not forward the raw URL or the original error message to diagnostics.
    melde(`[Fetch Error] Request ${safeRequestPath(input)} failed after ${Math.round(duration)}ms`, { name: error instanceof Error ? error.name : 'Error' });
    throw new Error('Netzwerkfehler bei der Server-Anfrage.');
  }
}

export async function askAIList(prompt: string): Promise<string[]> {
  const response = await fetchWithTimeout('/api/ai-list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
    retries: 0,
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  try {
    const text = await response.text();
    if (!text) return [];
    const data: unknown = JSON.parse(text);
    if (Array.isArray(data)) return data.filter((item): item is string => typeof item === 'string');
    if (data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)) {
      return ((data as { items: unknown[] }).items).filter((item): item is string => typeof item === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

export async function analyzeReflection(text: string): Promise<{mood?: "good"|"neutral"|"bad", tags?: string[], personName?: string}> {
  const response = await fetchWithTimeout('/api/analyze-reflection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    retries: 0,
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  const data = await parseJsonSafe(response);
  const mood = data.mood === 'good' || data.mood === 'neutral' || data.mood === 'bad' ? data.mood : undefined;
  const tags = Array.isArray(data.tags) ? data.tags.filter((item): item is string => typeof item === 'string') : undefined;
  const personName = typeof data.personName === 'string' ? data.personName : undefined;
  return { mood, tags, personName };
}
