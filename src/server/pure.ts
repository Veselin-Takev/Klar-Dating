export const EINWILLIGUNG_VERSION = 1;

export type EinwilligungsZweck = 'notwendig' | 'ki_auswertung' | 'fehlerberichte' | 'produktanalyse';

export interface EinwilligungRecord {
  version?: number;
  erteiltAm?: string;
  widerrufenAm?: string | null;
  zwecke?: Partial<Record<EinwilligungsZweck, boolean>> & Record<string, boolean | undefined>;
}

export function einwilligungGueltig(
  einwilligung: EinwilligungRecord | null | undefined,
  requiredVersion = EINWILLIGUNG_VERSION,
): boolean {
  if (!einwilligung || typeof einwilligung !== 'object') return false;
  if (typeof einwilligung.version !== 'number' || einwilligung.version < requiredVersion) return false;
  if (einwilligung.widerrufenAm) return false;
  return Boolean(einwilligung.zwecke && einwilligung.zwecke.notwendig !== false);
}

export function zweckErlaubt(
  einwilligung: EinwilligungRecord | null | undefined,
  zweck: EinwilligungsZweck | string,
): boolean {
  if (zweck === 'notwendig') return true;
  if (!einwilligung || typeof einwilligung !== 'object') return false;
  if (einwilligung.widerrufenAm) return false;
  return einwilligung.zwecke?.[zweck] === true;
}

export function isAdultFromBirthdate(geburtsdatum: string, referenceDate = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(geburtsdatum)) return false;
  const [yStr, mStr, dStr] = geburtsdatum.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dob.getTime())
    || dob.getUTCFullYear() !== year
    || dob.getUTCMonth() !== month - 1
    || dob.getUTCDate() !== day
  ) {
    return false;
  }
  const today = new Date(Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  ));
  if (dob > today) return false;
  let age = today.getUTCFullYear() - year;
  const monthDiff = today.getUTCMonth() - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < day)) {
    age -= 1;
  }
  return age >= 18 && age <= 120;
}

export function extractUidFromBearerHeader(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
    const decoded = typeof Buffer !== 'undefined'
      ? Buffer.from(base64 + pad, 'base64').toString('utf8')
      : atob(base64 + pad);
    const payload = JSON.parse(decoded) as Record<string, unknown>;
    const candidate = payload.user_id ?? payload.sub ?? payload.uid;
    if (typeof candidate === 'string' && candidate.trim().length > 0 && candidate.trim().length <= 128) {
      return candidate.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export type JournalMood = 'positive' | 'neutral' | 'negative';

export function inferJournalMood(text: unknown): JournalMood {
  if (typeof text !== 'string') return 'neutral';
  const normalized = text.toLowerCase();
  if (/schlecht|stress|unwohl|schwierig|traurig|enttäuscht|frust|genervt|anstrengend|komisch|negativ/.test(normalized)) {
    return 'negative';
  }
  if (/schön|toll|gut|warm|entspannt|glücklich|super|wunderbar|gelacht|begeistert|wohlgefühlt|positiv/.test(normalized)) {
    return 'positive';
  }
  return 'neutral';
}

export function buildAiCoachFallback(prompt: string): string {
  const normalized = prompt.toLowerCase();

  // ChatDatePlanner: smart date extraction JSON list
  if (
    normalized.includes('"confidence"')
    && normalized.includes('"date"')
    && normalized.includes('"time"')
    && normalized.includes('"idea"')
  ) {
    return '[]';
  }

  // ChatDatePlanner: 3 local date ideas JSON list
  if (
    normalized.includes('"title"')
    && normalized.includes('"description"')
    && normalized.includes('"time"')
    && normalized.includes('json')
  ) {
    return JSON.stringify([
      {
        title: 'Kaffee & Spaziergang im Park',
        description: 'Ein entspannter Spaziergang mit Spezialitätenkaffee, perfekt zum ungestörten Kennenlernen.',
        time: 'Samstag Nachmittag',
      },
      {
        title: 'Kleine Ausstellung & Café',
        description: 'Zusammen eine lokale Galerie besuchen und danach ganz in Ruhe über Eindrücke sprechen.',
        time: 'Freitag Abend',
      },
      {
        title: 'Wochenmarkt am Vormittag',
        description: 'Gemeinsam regionale Kleinigkeiten probieren und locker ins Gespräch kommen.',
        time: 'Sonntag Vormittag',
      },
    ]);
  }

  // DatePrepChecklistModal: 4 conversation starters JSON string array
  if (
    normalized.includes('json-array')
    && (normalized.includes('gesprächsaufhänger') || normalized.includes('icebreaker'))
  ) {
    return JSON.stringify([
      'Was war diese Woche ein kleiner Moment, der dir richtig gute Laune gemacht hat?',
      'Welchen Ort in der Stadt empfiehlst du Menschen, die zum ersten Mal hier sind?',
      'Gibt es ein Buch, einen Film oder ein Konzert, das dich zuletzt wirklich begeistert hat?',
      'Wie sieht für dich ein rundum gelungenes freies Wochenende aus?',
    ]);
  }

  // DateReflectionJournalWidget: JSON object with emotionalTone & insight
  if (normalized.includes('"emotionaltone"') && normalized.includes('"insight"')) {
    return JSON.stringify({
      emotionalTone: 'Reflektiert 🌿',
      insight:
        'Du nimmst dir bewusst Zeit, deine Eindrücke einzuordnen. Halte fest, was dir besonders Energie gegeben hat, und bleib beim nächsten Schritt ganz bei deinem eigenen Tempo.',
    });
  }

  // PDFResumeGenerator: JSON object with tagline, personalityTraits, funFacts, milestoneSummary
  if (
    normalized.includes('"tagline"')
    && normalized.includes('"personalitytraits"')
    && normalized.includes('"funfacts"')
  ) {
    return JSON.stringify({
      tagline: 'Offen für echte Gespräche und bewusste Begegnungen.',
      personalityTraits: [
        'Authentisch & klar im Austausch',
        'Neugierig auf Geschichten hinter dem ersten Eindruck',
        'Wertschätzend mit Sinn für Ruhe und Humor',
      ],
      funFacts: [
        'Guter Kaffee und ein Spaziergang schlagen jedes steife Dinner',
        'Schätzt ehrliche Antworten mehr als perfekte Floskeln',
      ],
      milestoneSummary: 'Du gehst deinen Weg bei Klar bewusst, reflektiert und in deinem eigenen Tempo.',
    });
  }

  // DailyPulseWidget: single short interest/trait tag (< 20 chars)
  if (
    normalized.includes('genau eine kurze eigenschaft')
    || normalized.includes('einem wort oder dieser kurzen phrase')
  ) {
    return 'Gute Gespräche';
  }

  // AICoach: dating roleplay start & continuation
  if (normalized.includes('dating-rollenspiel')) {
    if (normalized.includes('bisheriger verlauf:')) {
      const userTurns = (prompt.match(/^Ich:/gm) ?? []).length;
      if (userTurns >= 2) {
        return 'Das klingt wirklich sympathisch! Ich finde es angenehm, wie entspannt wir hier reden können – was machst du sonst am liebsten an einem freien Nachmittag?';
      }
      return 'Danke dir, mein Tag war richtig entspannt! Schön, dass es heute geklappt hat – hast du dir schon etwas ausgesucht oder sollen wir erst kurz ankommen?';
    }
    if (normalized.includes('peinliches schweigen')) {
      return 'Haha, gerade war es kurz ganz still – passiert mir auch manchmal bei ersten Treffen. Was war eigentlich das Schönste, das dir diese Woche passiert ist?';
    }
    if (normalized.includes('höflich abzusagen') || normalized.includes('ghosting')) {
      return 'Hey! Ich fand unser Treffen wirklich nett – hättest du Lust, dass wir uns nächste Woche noch einmal auf einen Kaffee sehen?';
    }
    if (normalized.includes('flirten')) {
      return 'Hey! Dein Profil hat mich direkt zum Schmunzeln gebracht – verrätst du mir, welcher Ort in der Stadt für dich sofort nach gutem Wochenende klingt?';
    }
    return 'Hi, schön dass du da bist! Das Café hier hat eine richtig angenehme Atmosphäre – wie war dein Weg hierher?';
  }

  return 'Bleib authentisch und knüpfe an ein konkretes gemeinsames Interesse an – eine kurze, offene Frage wirkt am natürlichsten.';
}

export interface PersistedSessionRecord {
  isAdult: boolean;
  geburtsdatum: string | null;
  einwilligung: Record<string, unknown> | null;
  partnerConsent: boolean;
  language: string;
  contactsUsed: number;
  contactedUids: string[];
  datePlans: Record<string, unknown>[];
  dateAvailability: Record<string, unknown>[];
  datePrepChecklist: Record<string, boolean>;
  gateAnswers: Record<string, string[]>;
  chatMessages: Record<string, Record<string, unknown>[]>;
  acknowledgedLegalUpdateIds: string[];
  foundingMemberRank: number | null;
}

export interface PersistedRuntimeState {
  version: 1;
  foundingCounter: number;
  sessions: Record<string, PersistedSessionRecord>;
  complianceAuditRecords: Record<string, unknown>[];
}

export interface RuntimeSessionLike {
  isAdult: boolean;
  geburtsdatum: string | null;
  einwilligung: unknown;
  partnerConsent: boolean;
  language: string;
  contactsUsed: number;
  contactedUids: Set<string>;
  datePlans: unknown[];
  dateAvailability: unknown[];
  datePrepChecklist: Record<string, boolean>;
  gateAnswers: Map<string, string[]>;
  chatMessages: Map<string, unknown[]>;
  acknowledgedLegalUpdateIds: Set<string>;
  foundingMemberRank: number | null;
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && key.length <= 160 && key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function serializeRuntimeState<T extends RuntimeSessionLike>(input: {
  sessions: Map<string, T>;
  complianceAuditRecords: unknown[];
  foundingCounter: number;
}): string {
  const sessions: Record<string, PersistedSessionRecord> = {};
  for (const [uid, state] of input.sessions.entries()) {
    if (!isSafeKey(uid)) continue;
    const gateAnswers: Record<string, string[]> = {};
    for (const [chatId, answers] of state.gateAnswers.entries()) {
      if (isSafeKey(chatId)) {
        gateAnswers[chatId] = answers.filter((a) => typeof a === 'string');
      }
    }
    const chatMessages: Record<string, Record<string, unknown>[]> = {};
    for (const [chatId, msgs] of state.chatMessages.entries()) {
      if (isSafeKey(chatId)) {
        chatMessages[chatId] = msgs.filter(isPlainRecord);
      }
    }
    const checklist: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(state.datePrepChecklist)) {
      if (isSafeKey(k) && typeof v === 'boolean') {
        checklist[k] = v;
      }
    }
    sessions[uid] = {
      isAdult: state.isAdult === true,
      geburtsdatum: typeof state.geburtsdatum === 'string' ? state.geburtsdatum : null,
      einwilligung: isPlainRecord(state.einwilligung) ? state.einwilligung : null,
      partnerConsent: state.partnerConsent === true,
      language: typeof state.language === 'string' && state.language.length <= 10 ? state.language : 'de',
      contactsUsed: Number.isFinite(state.contactsUsed) && state.contactsUsed >= 0 ? Math.floor(state.contactsUsed) : 0,
      contactedUids: [...state.contactedUids].filter((v) => typeof v === 'string'),
      datePlans: state.datePlans.filter(isPlainRecord),
      dateAvailability: state.dateAvailability.filter(isPlainRecord),
      datePrepChecklist: checklist,
      gateAnswers,
      chatMessages,
      acknowledgedLegalUpdateIds: [...state.acknowledgedLegalUpdateIds].filter((v) => typeof v === 'string'),
      foundingMemberRank:
        typeof state.foundingMemberRank === 'number' && Number.isFinite(state.foundingMemberRank)
          ? state.foundingMemberRank
          : null,
    };
  }

  const payload: PersistedRuntimeState = {
    version: 1,
    foundingCounter: Number.isFinite(input.foundingCounter) && input.foundingCounter >= 0 ? Math.floor(input.foundingCounter) : 42,
    sessions,
    complianceAuditRecords: input.complianceAuditRecords.filter(isPlainRecord).slice(0, 500),
  };
  return JSON.stringify(payload);
}

export function deserializeRuntimeState(raw: string): {
  sessions: Map<string, RuntimeSessionLike>;
  complianceAuditRecords: Record<string, unknown>[];
  foundingCounter: number;
} {
  const empty = {
    sessions: new Map<string, RuntimeSessionLike>(),
    complianceAuditRecords: [] as Record<string, unknown>[],
    foundingCounter: 42,
  };
  if (typeof raw !== 'string' || !raw.trim()) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!isPlainRecord(parsed) || parsed.version !== 1) return empty;

  const foundingCounter =
    typeof parsed.foundingCounter === 'number' && Number.isFinite(parsed.foundingCounter) && parsed.foundingCounter >= 0
      ? Math.floor(parsed.foundingCounter)
      : 42;

  const complianceAuditRecords = Array.isArray(parsed.complianceAuditRecords)
    ? parsed.complianceAuditRecords.filter(isPlainRecord).slice(0, 500)
    : [];

  const sessions = new Map<string, RuntimeSessionLike>();
  if (isPlainRecord(parsed.sessions)) {
    for (const [uid, entry] of Object.entries(parsed.sessions)) {
      if (!isSafeKey(uid) || !isPlainRecord(entry)) continue;
      const gateAnswers = new Map<string, string[]>();
      if (isPlainRecord(entry.gateAnswers)) {
        for (const [chatId, list] of Object.entries(entry.gateAnswers)) {
          if (isSafeKey(chatId) && Array.isArray(list)) {
            gateAnswers.set(chatId, list.filter((a): a is string => typeof a === 'string'));
          }
        }
      }
      const chatMessages = new Map<string, unknown[]>();
      if (isPlainRecord(entry.chatMessages)) {
        for (const [chatId, list] of Object.entries(entry.chatMessages)) {
          if (isSafeKey(chatId) && Array.isArray(list)) {
            chatMessages.set(chatId, list.filter(isPlainRecord));
          }
        }
      }
      const datePrepChecklist: Record<string, boolean> = {};
      if (isPlainRecord(entry.datePrepChecklist)) {
        for (const [k, v] of Object.entries(entry.datePrepChecklist)) {
          if (isSafeKey(k) && typeof v === 'boolean') {
            datePrepChecklist[k] = v;
          }
        }
      }
      sessions.set(uid, {
        isAdult: entry.isAdult === true,
        geburtsdatum: typeof entry.geburtsdatum === 'string' ? entry.geburtsdatum : null,
        einwilligung: isPlainRecord(entry.einwilligung) ? entry.einwilligung : null,
        partnerConsent: entry.partnerConsent === true,
        language: typeof entry.language === 'string' && entry.language.length <= 10 ? entry.language : 'de',
        contactsUsed:
          typeof entry.contactsUsed === 'number' && Number.isFinite(entry.contactsUsed) && entry.contactsUsed >= 0
            ? Math.floor(entry.contactsUsed)
            : 0,
        contactedUids: new Set(
          Array.isArray(entry.contactedUids) ? entry.contactedUids.filter((v): v is string => typeof v === 'string') : [],
        ),
        datePlans: Array.isArray(entry.datePlans) ? entry.datePlans.filter(isPlainRecord) : [],
        dateAvailability: Array.isArray(entry.dateAvailability) ? entry.dateAvailability.filter(isPlainRecord) : [],
        datePrepChecklist,
        gateAnswers,
        chatMessages,
        acknowledgedLegalUpdateIds: new Set(
          Array.isArray(entry.acknowledgedLegalUpdateIds)
            ? entry.acknowledgedLegalUpdateIds.filter((v): v is string => typeof v === 'string')
            : [],
        ),
        foundingMemberRank:
          typeof entry.foundingMemberRank === 'number' && Number.isFinite(entry.foundingMemberRank)
            ? entry.foundingMemberRank
            : null,
      });
    }
  }

  return { sessions, complianceAuditRecords, foundingCounter };
}

export interface ServerBindConfig {
  port: number;
  host: string;
}

function parseValidPort(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return parsed >= 1 && parsed <= 65535 ? parsed : null;
}

export function resolveServerBindConfig(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ServerBindConfig {
  let cliPort: number | null = null;
  let cliHost: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') {
      const next = parseValidPort(argv[i + 1]);
      if (next !== null) {
        cliPort = next;
        i += 1;
      }
    } else if (arg.startsWith('--port=')) {
      const next = parseValidPort(arg.slice('--port='.length));
      if (next !== null) cliPort = next;
    } else if (arg === '--host') {
      const candidate = argv[i + 1]?.trim();
      if (candidate && !candidate.startsWith('-') && candidate.length <= 253) {
        cliHost = candidate;
        i += 1;
      }
    } else if (arg.startsWith('--host=')) {
      const candidate = arg.slice('--host='.length).trim();
      if (candidate && candidate.length <= 253) cliHost = candidate;
    }
  }

  const isProd = env.NODE_ENV === 'production';
  const port = isProd
    ? (cliPort ?? parseValidPort(env.PORT) ?? parseValidPort(env.DEFAULT_APP_PORT) ?? 3000)
    : (cliPort ?? parseValidPort(env.DEFAULT_APP_PORT) ?? parseValidPort(env.PORT) ?? 3000);

  const envHost = env.HOST?.trim();
  const host = cliHost ?? (envHost && envHost.length <= 253 ? envHost : '0.0.0.0');

  return { port, host };
}


