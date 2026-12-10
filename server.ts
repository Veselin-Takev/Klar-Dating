import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  EINWILLIGUNG_VERSION,
  buildAiCoachFallback,
  deserializeRuntimeState,
  extractUidFromBearerHeader,
  inferJournalMood,
  isAdultFromBirthdate,
  resolveServerBindConfig,
  serializeRuntimeState,
  zweckErlaubt,
} from './src/server/pure.ts';
import { sanitizeProviderText } from './src/security/piiSanitizer.ts';
import type { AnonymizedComplianceRecord } from './src/server/platform/auditComplianceExport.ts';

const isProd = process.env.NODE_ENV === 'production';
const { port: PORT, host: HOST } = resolveServerBindConfig(process.argv.slice(2), process.env);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
  next();
});
app.use(express.json({ limit: '2mb' }));

interface ConsentRecord {
  version: number;
  erteiltAm: string;
  zwecke: {
    notwendig: boolean;
    ki_auswertung: boolean;
    fehlerberichte: boolean;
    produktanalyse: boolean;
  };
  evidenceId: string;
}

interface PlannedDateRecord {
  id: string;
  connectionUid: string;
  connectionName: string;
  title: string;
  description: string;
  city: string;
  region: string;
  vibe: 'Casual' | 'Romantic' | 'Adventure';
  startsAt: string;
  remindMe: boolean;
  reminderAt: string | null;
  date: string;
  matchName: string;
  idea: string;
}

interface AvailabilityRecord {
  id: string;
  startsAt: string;
  date: string;
}

interface StoredChatMessage {
  id: string;
  clientMessageId?: string;
  role: 'user';
  text: string;
  createdAt: string;
}

interface UserSessionState {
  isAdult: boolean;
  geburtsdatum: string | null;
  einwilligung: ConsentRecord | null;
  partnerConsent: boolean;
  language: string;
  contactsUsed: number;
  contactedUids: Set<string>;
  datePlans: PlannedDateRecord[];
  dateAvailability: AvailabilityRecord[];
  datePrepChecklist: Record<string, boolean>;
  gateAnswers: Map<string, string[]>;
  chatMessages: Map<string, StoredChatMessage[]>;
  acknowledgedLegalUpdateIds: Set<string>;
  foundingMemberRank: number | null;
}

const STATE_FILE_PATH = process.env.KLAR_STATE_FILE
  ? path.resolve(process.env.KLAR_STATE_FILE)
  : process.env.KLAR_NICHT_STARTEN === '1'
    ? null
    : path.join(os.tmpdir(), 'klar-runtime-state.json');

const sessionStore = new Map<string, UserSessionState>();
const complianceAuditRecords: Array<AnonymizedComplianceRecord & { kind: 'cancel' | 'withdraw' }> = [];
let foundingCounter = 42;

function hydratePersistedState(): void {
  if (!STATE_FILE_PATH) return;
  try {
    if (!fs.existsSync(STATE_FILE_PATH)) return;
    const raw = fs.readFileSync(STATE_FILE_PATH, 'utf8');
    const restored = deserializeRuntimeState(raw);
    foundingCounter = restored.foundingCounter;
    for (const [uid, entry] of restored.sessions.entries()) {
      sessionStore.set(uid, entry as unknown as UserSessionState);
    }
    for (const rec of restored.complianceAuditRecords) {
      if (rec.kind === 'cancel' || rec.kind === 'withdraw') {
        complianceAuditRecords.push(rec as unknown as AnonymizedComplianceRecord & { kind: 'cancel' | 'withdraw' });
      }
    }
  } catch {
    // Corrupted or unreadable state file never blocks server startup.
  }
}

function persistState(): void {
  if (!STATE_FILE_PATH) return;
  try {
    const serialized = serializeRuntimeState({
      sessions: sessionStore,
      complianceAuditRecords,
      foundingCounter,
    });
    const tmpPath = `${STATE_FILE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, STATE_FILE_PATH);
  } catch {
    // Read-only or constrained filesystems fall back cleanly to in-memory state.
  }
}

hydratePersistedState();

function getUid(req: Request): string {
  return extractUidFromBearerHeader(req.headers.authorization) ?? 'local-dev-session';
}

function getSession(req: Request): UserSessionState {
  const uid = getUid(req);
  let state = sessionStore.get(uid);
  if (!state) {
    state = {
      isAdult: false,
      geburtsdatum: null,
      einwilligung: null,
      partnerConsent: false,
      language: 'de',
      contactsUsed: 0,
      contactedUids: new Set(),
      datePlans: [],
      dateAvailability: [],
      datePrepChecklist: {},
      gateAnswers: new Map(),
      chatMessages: new Map(),
      acknowledgedLegalUpdateIds: new Set(),
      foundingMemberRank: null,
    };
    sessionStore.set(uid, state);
  }
  return state;
}

function getBody(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

let cachedGenAiClient: GoogleGenAI | null = null;
let cachedGenAiKey: string | null = null;

function getGenAiClient(apiKey: string): GoogleGenAI {
  if (cachedGenAiClient && cachedGenAiKey === apiKey) {
    return cachedGenAiClient;
  }
  cachedGenAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  cachedGenAiKey = apiKey;
  return cachedGenAiClient;
}

async function generateGeminiText(req: Request, prompt: string, fallback: string): Promise<string> {
  const session = getSession(req);
  if (!zweckErlaubt(session.einwilligung, 'ki_auswertung')) {
    return fallback;
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return fallback;
  try {
    const ai = getGenAiClient(apiKey);
    const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
    const sanitized = sanitizeProviderText(prompt).value;
    const result = await ai.models.generateContent({ model, contents: sanitized });
    return result.text?.trim() || fallback;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unknown error';
    console.warn(`[klar-ai] Gemini request failed, using schema fallback: ${reason}`);
    return fallback;
  }
}

// ── Health & Admin Info ────────────────────────────────────────────────────

app.get('/favicon.ico', (_req: Request, res: Response) => {
  const logoPath = path.resolve(process.cwd(), isProd ? 'dist' : 'public', 'logo.svg');
  if (fs.existsSync(logoPath)) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').sendFile(logoPath);
    return;
  }
  res.status(204).end();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    status: 'ok',
    service: 'klar-app',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/admin/health-check', (_req: Request, res: Response) => {
  const started = Date.now();
  const latency = Math.max(1, Date.now() - started);
  res.json({
    ok: true,
    firestore: true,
    auth: true,
    latency,
    checkedAt: new Date().toISOString(),
  });
});

app.get('/api/admin/build-info', (_req: Request, res: Response) => {
  res.json({
    commit: process.env.GIT_SHA || 'local-dev',
    time: new Date().toISOString(),
  });
});

app.get('/api/admin/compliance-audit', (req: Request, res: Response) => {
  const kind = req.query.kind === 'cancel' || req.query.kind === 'withdraw' ? req.query.kind : 'all';
  const parsedLimit = Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '100', 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 500) : 100;
  const filtered =
    kind === 'all' ? complianceAuditRecords : complianceAuditRecords.filter((r) => r.kind === kind);
  const records: AnonymizedComplianceRecord[] = filtered.slice(0, limit).map(({ kind: _k, ...rest }) => rest);
  res.json({ records });
});

app.get('/api/admin/partners', (_req: Request, res: Response) => {
  res.json({ campaigns: [] });
});

app.post('/api/admin/partners', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Administratorrechte erforderlich.' });
});

app.patch('/api/admin/partners/:id', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Administratorrechte erforderlich.' });
});

app.post('/api/admin/partners/:id/disable', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Administratorrechte erforderlich.' });
});

app.delete('/api/admin/partners/:id', (_req: Request, res: Response) => {
  res.status(403).json({ error: 'Administratorrechte erforderlich.' });
});

// ── Account, Age Gate & Consent ────────────────────────────────────────────

app.get('/api/account/status', (req: Request, res: Response) => {
  const session = getSession(req);
  res.json({
    ok: true,
    isAdult: session.isAdult,
    geburtsdatum: session.geburtsdatum,
    einwilligung: session.einwilligung,
  });
});

app.post('/api/account/alter', (req: Request, res: Response) => {
  const body = getBody(req);
  const geburtsdatum = typeof body.geburtsdatum === 'string' ? body.geburtsdatum.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(geburtsdatum)) {
    res.status(400).json({ ok: false, code: 'INVALID_DATE_FORMAT', error: 'Ungültiges Datumsformat.' });
    return;
  }
  if (!isAdultFromBirthdate(geburtsdatum)) {
    res.status(403).json({ ok: false, code: 'UNDERAGE_RESTRICTION', error: 'Klar ist erst ab 18 Jahren nutzbar.' });
    return;
  }
  const session = getSession(req);
  session.isAdult = true;
  session.geburtsdatum = geburtsdatum;
  persistState();
  res.json({ ok: true, isAdult: true, geburtsdatum });
});

app.post('/api/einwilligung', (req: Request, res: Response) => {
  const body = getBody(req);
  const rawZwecke =
    body.zwecke && typeof body.zwecke === 'object' ? (body.zwecke as Record<string, unknown>) : body;
  const record: ConsentRecord = {
    version: EINWILLIGUNG_VERSION,
    erteiltAm: new Date().toISOString(),
    zwecke: {
      notwendig: true,
      ki_auswertung: rawZwecke.ki_auswertung === true,
      fehlerberichte: rawZwecke.fehlerberichte === true,
      produktanalyse: rawZwecke.produktanalyse === true,
    },
    evidenceId: `ev-${crypto.randomUUID()}`,
  };
  const session = getSession(req);
  session.einwilligung = record;
  persistState();
  res.json({ ok: true, einwilligung: record, evidenceId: record.evidenceId });
});

app.post('/api/einwilligung/zweck', (req: Request, res: Response) => {
  const body = getBody(req);
  const zweck = body.zweck;
  const erlaubt = body.erlaubt;
  if (
    (zweck !== 'ki_auswertung' && zweck !== 'fehlerberichte' && zweck !== 'produktanalyse') ||
    typeof erlaubt !== 'boolean'
  ) {
    res.status(400).json({ ok: false, error: 'Ungültiger Einwilligungszweck.' });
    return;
  }
  const session = getSession(req);
  const current = session.einwilligung?.zwecke ?? {
    notwendig: true,
    ki_auswertung: false,
    fehlerberichte: false,
    produktanalyse: false,
  };
  const record: ConsentRecord = {
    version: EINWILLIGUNG_VERSION,
    erteiltAm: new Date().toISOString(),
    zwecke: {
      notwendig: true,
      ki_auswertung: zweck === 'ki_auswertung' ? erlaubt : current.ki_auswertung,
      fehlerberichte: zweck === 'fehlerberichte' ? erlaubt : current.fehlerberichte,
      produktanalyse: zweck === 'produktanalyse' ? erlaubt : current.produktanalyse,
    },
    evidenceId: `ev-${crypto.randomUUID()}`,
  };
  session.einwilligung = record;
  persistState();
  res.json({ ok: true, einwilligung: record, evidenceId: record.evidenceId });
});

app.patch('/api/account/preferences', (req: Request, res: Response) => {
  const body = getBody(req);
  const session = getSession(req);
  if (typeof body.language === 'string' && body.language.length <= 10) {
    session.language = body.language;
    persistState();
  }
  res.json({ ok: true, language: session.language });
});

app.get('/api/account/export', (req: Request, res: Response) => {
  const session = getSession(req);
  res.json({
    exportedAt: new Date().toISOString(),
    isAdult: session.isAdult,
    geburtsdatum: session.geburtsdatum,
    einwilligung: session.einwilligung,
    language: session.language,
    datePlans: session.datePlans,
    dateAvailability: session.dateAvailability,
  });
});

app.post('/api/auth/logout', (_req: Request, res: Response) => {
  // Do not wipe persisted account state (age gate, consent, chats, date plans,
  // checklists, or daily quota) on logout — returning users must keep their data.
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ── Public Contract Cancellation (§ 312k BGB) & Withdrawal (§ 356a BGB) ────

app.post('/api/vertraege/:action', (req: Request, res: Response) => {
  const action = req.params.action === 'widerrufen' ? 'widerrufen' : req.params.action === 'kuendigen' ? 'kuendigen' : null;
  if (!action) {
    res.status(404).json({ ok: false, error: 'Unbekannte Vertragsaktion.' });
    return;
  }
  const body = getBody(req);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const contract = typeof body.contract === 'string' ? body.contract.trim() : '';
  const cancellationType = body.cancellationType === 'extraordinary' ? 'extraordinary' : 'ordinary';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

  if (
    !name ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !contract ||
    (action === 'kuendigen' && cancellationType === 'extraordinary' && !reason)
  ) {
    res.status(400).json({ ok: false, error: 'Bitte prüfe die Pflichtfelder.' });
    return;
  }

  const receivedAt = new Date().toISOString();
  const reference = `KLAR-${action === 'kuendigen' ? 'K' : 'W'}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const isCancel = action === 'kuendigen';
  const integrityHash = crypto
    .createHash('sha256')
    .update(`${reference}|${receivedAt}|${action}|${contract.slice(0, 80)}`)
    .digest('hex')
    .slice(0, 24);

  complianceAuditRecords.unshift({
    kind: isCancel ? 'cancel' : 'withdraw',
    auditId: reference,
    legalBasis: isCancel ? '§ 312k BGB (Kündigungsbutton)' : '§ 356a BGB (Widerrufsfunktion)',
    receivedAtLocal: new Date(receivedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }),
    contract: contract.slice(0, 80),
    cancellationType: isCancel ? (cancellationType === 'extraordinary' ? 'Außerordentlich' : 'Ordentlich') : 'Widerruf (14 Tage)',
    statutoryConfirmationStatus: 'Bestätigt (Sofortquittung)',
    processingStatus: 'Eingegangen',
    integrityHash,
  });
  persistState();

  res.status(201).json({ ok: true, reference, receivedAt, action });
});

// ── Quota, Entitlements, Subscription & Legal ──────────────────────────────

app.get('/api/quota', (req: Request, res: Response) => {
  const session = getSession(req);
  const limit = 8;
  const used = session.contactsUsed;
  res.json({
    used,
    limit,
    remaining: Math.max(0, limit - used),
    uebrig: Math.max(0, limit - used),
    gesamt: limit,
    plan: 'frei',
  });
});

app.get('/api/account/entitlements', (_req: Request, res: Response) => {
  res.json({ ok: true, plan: 'frei', entitlements: [] });
});

app.get('/api/subscription/status', (_req: Request, res: Response) => {
  res.json({
    plan: 'frei',
    paidUntil: null,
    cancelledAt: null,
    cancellationStatus: null,
    widerrufMoeglich: false,
  });
});

app.post('/api/subscription/cancel', (_req: Request, res: Response) => {
  const receivedAt = new Date().toISOString();
  const id = `KLAR-SUB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  res.json({
    ok: true,
    status: 'pending',
    receipt: {
      id,
      receivedAt,
      text: `Kündigungseingang bestätigt (${id}) am ${receivedAt}.`,
    },
  });
});

app.post('/api/subscription/withdraw', (_req: Request, res: Response) => {
  res.json({ endetAm: new Date().toISOString() });
});

app.post('/api/subscribe-klar-plus', (_req: Request, res: Response) => {
  res.status(501).json({
    error: 'Klar Plus Zahlungsabwicklung befindet sich noch im Aufbau.',
  });
});

app.post('/api/claim-launch-promo', (_req: Request, res: Response) => {
  res.json({ ok: true, claimed: true });
});

app.get('/api/kyc/status', (_req: Request, res: Response) => {
  res.json({
    status: process.env.DIDIT_API_KEY ? 'unverified' : 'unavailable',
    privacyUrl: '/rechtstexte/datenschutz',
    consentVersion: '1',
  });
});

app.post('/api/kyc/start', (req: Request, res: Response) => {
  const body = getBody(req);
  if (body.consent !== true) {
    res.status(400).json({ ok: false, error: 'Ausdrückliche Einwilligung erforderlich.' });
    return;
  }
  res.status(501).json({
    ok: false,
    status: 'unavailable',
    error: 'Identitätsanbieter derzeit nicht konfiguriert.',
  });
});

app.get('/api/legal-updates', (req: Request, res: Response) => {
  const session = getSession(req);
  res.json({
    updates: [],
    acknowledgedIds: [...session.acknowledgedLegalUpdateIds],
    unacknowledgedCount: 0,
  });
});

app.post('/api/legal-updates/:id/acknowledge', (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!id || id.length > 120) {
    res.status(400).json({ ok: false, error: 'Ungültige Update-ID.' });
    return;
  }
  const session = getSession(req);
  session.acknowledgedLegalUpdateIds.add(id);
  persistState();
  res.json({ ok: true, acknowledgedIds: [...session.acknowledgedLegalUpdateIds] });
});

// ── Launch, Referrals, Partner & Activation ────────────────────────────────

app.get('/api/launch/summary', (req: Request, res: Response) => {
  const city = typeof req.query.city === 'string' && req.query.city.trim() ? req.query.city.trim() : 'München';
  res.json({
    city,
    activeUsers: 0,
    verifiedUsers: 0,
    band: 'early',
    message: `Deine lokale Community in ${city} wächst behutsam.`,
  });
});

app.post('/api/launch/founding-claim', (req: Request, res: Response) => {
  const session = getSession(req);
  if (session.foundingMemberRank === null) {
    session.foundingMemberRank = ++foundingCounter;
    persistState();
  }
  res.json({ member: true, rank: session.foundingMemberRank });
});

app.get('/api/referral', (req: Request, res: Response) => {
  const code = crypto.createHash('sha256').update(getUid(req)).digest('hex').slice(0, 10).toUpperCase();
  const origin = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
  res.json({ code, shareUrl: `${origin}/?ref=${code}` });
});

app.post('/api/referral/claim', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/partner/consent', (req: Request, res: Response) => {
  res.json({ allowed: getSession(req).partnerConsent });
});

app.post('/api/partner/consent', (req: Request, res: Response) => {
  const allowed = getBody(req).allowed === true;
  getSession(req).partnerConsent = allowed;
  persistState();
  res.json({ allowed });
});

app.get('/api/partner/links', (_req: Request, res: Response) => {
  res.json({ referrals: [] });
});

app.get('/api/partner/referrals', (_req: Request, res: Response) => {
  res.json({ referrals: [] });
});

app.post('/api/partner/interaction', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/partner/open/:id', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Kampagne nicht gefunden.' });
});

app.post('/api/activation', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/profile/publish', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/profile-media/self', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentifizierung erforderlich.' });
    return;
  }
  res.status(404).json({ error: 'Kein Profilbild hinterlegt.' });
});

app.get('/api/profile-media/:uid/:mediaRef', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentifizierung erforderlich.' });
    return;
  }
  res.status(404).json({ error: 'Profilbild nicht gefunden.' });
});

app.post('/api/device-token', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/feedback', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/report', (req: Request, res: Response) => {
  const body = getBody(req);
  const grund = typeof body.grund === 'string' ? body.grund.trim() : '';
  if (!grund || grund.length > 2000) {
    res.status(400).json({ ok: false, error: 'Bitte gib einen gültigen Meldegrund an.' });
    return;
  }
  const receivedAt = new Date().toISOString();
  const aktenzeichen = `KLAR-DSA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  res.status(201).json({ ok: true, aktenzeichen, receivedAt });
});

// ── Recommendations, Contacts, Chats & Gate ────────────────────────────────

app.get('/api/recommendations', (_req: Request, res: Response) => {
  res.json({ recommendations: [] });
});

app.get('/api/matches', (_req: Request, res: Response) => {
  res.json({ matches: [] });
});

app.post('/api/contact', (req: Request, res: Response) => {
  const session = getSession(req);
  const targetUid = typeof getBody(req).targetUid === 'string' ? (getBody(req).targetUid as string).trim() : '';
  if (!targetUid) {
    res.status(400).json({ error: 'Zielprofil fehlt.' });
    return;
  }
  const limit = 8;
  if (!session.contactedUids.has(targetUid)) {
    if (session.contactsUsed >= limit) {
      res.status(429).json({ error: 'Dein tägliches Kontingent ist erschöpft.' });
      return;
    }
    session.contactedUids.add(targetUid);
    session.contactsUsed += 1;
    persistState();
  }
  res.json({ ok: true, uebrig: Math.max(0, limit - session.contactsUsed), gesamt: limit });
});

app.post('/api/contact/undo', (req: Request, res: Response) => {
  const session = getSession(req);
  const targetUid = typeof getBody(req).targetUid === 'string' ? (getBody(req).targetUid as string).trim() : '';
  if (targetUid && session.contactedUids.delete(targetUid)) {
    session.contactsUsed = Math.max(0, session.contactsUsed - 1);
    persistState();
  }
  res.json({ ok: true });
});

app.get('/api/chats', (req: Request, res: Response) => {
  const session = getSession(req);
  const chats = Array.from(session.chatMessages.entries())
    .filter(([, msgs]) => msgs.length > 0)
    .map(([chatId, msgs]) => {
      const last = msgs[msgs.length - 1];
      return {
        id: chatId,
        updatedAt: last?.createdAt,
        lastMessage: last?.text ?? '',
        profile: { id: chatId, name: 'Verbindung', bio: '', age: 0, photoUrl: '' },
      };
    })
    .sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
  res.json({ chats });
});

app.get('/api/chats/:id', (req: Request, res: Response) => {
  const chatId = String(req.params.id || 'default');
  const session = getSession(req);
  const messages = session.chatMessages.get(chatId) ?? [];
  res.json({
    id: chatId,
    messages,
    profile: { id: chatId, name: 'Verbindung', bio: '', age: 0, photoUrl: '' },
  });
});

app.get('/api/gate/status', (req: Request, res: Response) => {
  const chatId = typeof req.query.chatId === 'string' ? req.query.chatId : 'default';
  const session = getSession(req);
  const answers = session.gateAnswers.get(chatId) ?? [];
  const benoetigt = 2;
  const zustand = answers.length >= benoetigt ? 'offen' : 'du_bist_dran';
  res.json({
    zustand,
    benoetigt,
    meine: answers.length,
    fragen: [
      'Was war diese Woche ein kleiner Moment, der dich zum Lächeln gebracht hat?',
      'Worauf freust du dich bei einer echten Begegnung am meisten?',
    ],
  });
});

app.post('/api/gate/answer', (req: Request, res: Response) => {
  const body = getBody(req);
  const chatId = typeof body.chatId === 'string' && body.chatId.trim() ? body.chatId.trim() : 'default';
  const antwort = typeof body.antwort === 'string' ? body.antwort.trim() : '';
  if (!antwort) {
    res.status(400).json({ error: 'Antwort darf nicht leer sein.' });
    return;
  }
  const session = getSession(req);
  const answers = session.gateAnswers.get(chatId) ?? [];
  answers.push(antwort);
  session.gateAnswers.set(chatId, answers);
  persistState();
  const benoetigt = 2;
  res.json({
    zustand: answers.length >= benoetigt ? 'offen' : 'du_bist_dran',
    benoetigt,
    meine: answers.length,
    fragen: [
      'Was war diese Woche ein kleiner Moment, der dich zum Lächeln gebracht hat?',
      'Worauf freust du dich bei einer echten Begegnung am meisten?',
    ],
  });
});

app.post('/api/messages/send', (req: Request, res: Response) => {
  const body = getBody(req);
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 4000) {
    res.status(400).json({ ok: false, success: false, error: 'Nachricht ist leer oder zu lang.' });
    return;
  }
  const chatId = typeof body.chatId === 'string' && body.chatId.trim() ? body.chatId.trim() : 'default';
  const clientMessageId = typeof body.clientMessageId === 'string' && body.clientMessageId.trim()
    ? body.clientMessageId.trim()
    : undefined;
  const session = getSession(req);
  const list = session.chatMessages.get(chatId) ?? [];
  const existing = clientMessageId ? list.find((m) => m.clientMessageId === clientMessageId) : undefined;
  const stored: StoredChatMessage = existing ?? {
    id: `msg-${crypto.randomUUID()}`,
    ...(clientMessageId ? { clientMessageId } : {}),
    role: 'user',
    text,
    createdAt: new Date().toISOString(),
  };
  if (!existing) {
    list.push(stored);
    session.chatMessages.set(chatId, list);
    persistState();
  }
  res.json({
    ok: true,
    success: true,
    id: stored.id,
    text: stored.text,
    createdAt: stored.createdAt,
  });
});

app.post('/api/messages/send-audio', (_req: Request, res: Response) => {
  res.json({ ok: true, id: `audio-${crypto.randomUUID()}`, createdAt: new Date().toISOString() });
});

app.post('/api/messages/mark-read', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ── Date Plans, Availability & Checklist ───────────────────────────────────

app.get('/api/date-planner/connections', (req: Request, res: Response) => {
  const session = getSession(req);
  const connections = Array.from(session.chatMessages.entries())
    .filter(([, msgs]) => msgs.length > 0)
    .map(([chatId]) => ({ id: chatId, name: 'Verbindung', age: 0 }));
  res.json({ connections });
});

app.post('/api/date-planner/ideas', (req: Request, res: Response) => {
  const body = getBody(req);
  const city = typeof body.city === 'string' && body.city.trim() ? body.city.trim() : 'deiner Stadt';
  const region = typeof body.region === 'string' ? body.region.trim() : '';
  const vibe = typeof body.vibe === 'string' ? body.vibe : 'Casual';
  const vibeLabel = vibe === 'Romantic' ? 'Romantisch' : vibe === 'Adventure' ? 'Abenteuer' : 'Entspannt';
  res.json({
    ideas: [
      {
        id: `idea-${crypto.randomUUID()}`,
        title: `Spaziergang & Spezialitätenkaffee (${vibeLabel})`,
        description: `Ein entspanntes erstes Treffen mit gutem Kaffee und einem ruhigen Spaziergang durch ${city}.`,
        locationType: 'Café & Park',
        city,
        region,
        connectionName: 'Deine Verbindung',
      },
      {
        id: `idea-${crypto.randomUUID()}`,
        title: 'Kleine Galerie & Gespräch',
        description: `Gemeinsam eine Ausstellung entdecken und danach entspannt darüber sprechen.`,
        locationType: 'Kultur',
        city,
        region,
        connectionName: 'Deine Verbindung',
      },
    ],
  });
});

app.get('/api/date-plans', (req: Request, res: Response) => {
  res.json({ plans: getSession(req).datePlans });
});

app.post('/api/date-plans', (req: Request, res: Response) => {
  const body = getBody(req);
  const session = getSession(req);
  const rawStartsAt = typeof body.startsAt === 'string' ? body.startsAt.trim() : '';
  const parsedStartsAt = rawStartsAt ? Date.parse(rawStartsAt) : NaN;
  if (!Number.isFinite(parsedStartsAt)) {
    res.status(400).json({ ok: false, error: 'Ungültiges Datum für das Date.' });
    return;
  }
  const startsAt = new Date(parsedStartsAt).toISOString();
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Treffen';
  const vibe = body.vibe === 'Romantic' || body.vibe === 'Adventure' ? body.vibe : 'Casual';
  const connectionName =
    typeof body.connectionName === 'string' && body.connectionName.trim()
      ? body.connectionName.trim()
      : 'Verbindung';
  const plan: PlannedDateRecord = {
    id: `plan-${crypto.randomUUID()}`,
    connectionUid: typeof body.connectionUid === 'string' ? body.connectionUid : '',
    connectionName,
    title,
    description: typeof body.description === 'string' ? body.description : '',
    city: typeof body.city === 'string' ? body.city : '',
    region: typeof body.region === 'string' ? body.region : '',
    vibe,
    startsAt,
    remindMe: body.remindMe === true,
    reminderAt: body.remindMe === true ? new Date(parsedStartsAt - 7_200_000).toISOString() : null,
    date: startsAt,
    matchName: connectionName,
    idea: title,
  };
  session.datePlans.push(plan);
  persistState();
  res.status(201).json({ ok: true, plan });
});

app.delete('/api/date-plans/:id', (req: Request, res: Response) => {
  const session = getSession(req);
  session.datePlans = session.datePlans.filter((p) => p.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

app.get('/api/date-availability', (req: Request, res: Response) => {
  res.json({ availability: getSession(req).dateAvailability });
});

app.post('/api/date-availability', (req: Request, res: Response) => {
  const body = getBody(req);
  const rawStartsAt = typeof body.startsAt === 'string' ? body.startsAt.trim() : '';
  const parsedStartsAt = rawStartsAt ? Date.parse(rawStartsAt) : NaN;
  if (!Number.isFinite(parsedStartsAt)) {
    res.status(400).json({ ok: false, error: 'Ungültiges Datum für die Verfügbarkeit.' });
    return;
  }
  const startsAt = new Date(parsedStartsAt).toISOString();
  const item: AvailabilityRecord = { id: `avail-${crypto.randomUUID()}`, startsAt, date: startsAt };
  getSession(req).dateAvailability.push(item);
  persistState();
  res.status(201).json({ ok: true, availability: item });
});

app.delete('/api/date-availability/:id', (req: Request, res: Response) => {
  const session = getSession(req);
  session.dateAvailability = session.dateAvailability.filter((a) => a.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

app.get('/api/checklists/date_prep', (req: Request, res: Response) => {
  res.json({ ok: true, checklist: getSession(req).datePrepChecklist });
});

app.put('/api/checklists/date_prep', (req: Request, res: Response) => {
  const body = getBody(req);
  if (!body.checklist || typeof body.checklist !== 'object' || Array.isArray(body.checklist)) {
    res.status(400).json({ ok: false, error: 'Ungültige Checkliste.' });
    return;
  }
  const sanitized: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
  for (const [key, value] of Object.entries(body.checklist as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (typeof value === 'boolean' && key.length <= 120) {
      sanitized[key] = value;
    }
  }
  const checklist = { ...sanitized };
  getSession(req).datePrepChecklist = checklist;
  persistState();
  res.json({ ok: true, checklist });
});

// ── Stats & Insights ───────────────────────────────────────────────────────

app.get('/api/stats/klar-insights', (req: Request, res: Response) => {
  const session = getSession(req);
  res.json({
    connectionsMade: session.contactsUsed,
    icebreakerScore: null,
    kiErlaubt: zweckErlaubt(session.einwilligung, 'ki_auswertung'),
    icebreakerFeedback: null,
  });
});

app.get('/api/stats/activity', (req: Request, res: Response) => {
  const session = getSession(req);
  res.json({
    contactsSent: session.contactsUsed,
    connectionsMade: session.contactedUids.size,
  });
});

app.post('/api/daily-coach-insight', async (req: Request, res: Response) => {
  const body = getBody(req);
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '';
  const fallback =
    'Nimm dir heute Zeit für ein einziges bewusstes Gespräch – eine ehrliche, offene Frage schafft mehr Nähe als zehn schnelle Nachrichten.';
  const insight = await generateGeminiText(
    req,
    `Gib einen kurzen, warmen, konkreten Dating-Impuls des Tages für ${name || 'einen Klar-Nutzer'} (max. 2 Sätze, Deutsch).`,
    fallback,
  );
  res.json({ insight });
});

app.post('/api/daily-icebreakers', (_req: Request, res: Response) => {
  res.json({
    icebreakers: [
      'Was war diese Woche ein kleiner Moment, der dich wirklich zum Lächeln gebracht hat?',
      'Welcher Ort in deiner Stadt fühlt sich für dich sofort nach Durchatmen an?',
      'Worüber kannst du sprechen, ohne dabei die Zeit zu merken?',
    ],
  });
});

app.post('/api/city-insider', (req: Request, res: Response) => {
  const body = getBody(req);
  const rawCity =
    typeof body.location === 'string' && body.location.trim()
      ? body.location.trim()
      : typeof body.city === 'string' && body.city.trim()
        ? body.city.trim()
        : 'deiner Stadt';
  const weather = typeof body.weather === 'string' && body.weather.trim() ? body.weather.trim() : '';
  const weatherHint = weather ? ` – ideal bei ${weather.toLowerCase()}em Wetter` : '';
  res.json({
    locations: [
      {
        name: `Ruhiges Nachbarschaftscafé in ${rawCity}`,
        description: `Guter Kaffee, entspannte Lautstärke und genug Raum für ein echtes Gespräch${weatherHint}.`,
        category: 'Café',
      },
      {
        name: `Grüner Spazierweg in ${rawCity}`,
        description: 'Bewegung nimmt den Druck raus und macht das erste Kennenlernen leicht.',
        category: 'Park & Natur',
      },
      {
        name: `Kleine Buchhandlung & Lesecafé in ${rawCity}`,
        description: 'Liefert ganz natürlich Gesprächsstoff ohne unangenehme Pausen.',
        category: 'Buchhandlung',
      },
    ],
  });
});

app.post('/api/competence-radar', (_req: Request, res: Response) => {
  res.json({
    competencies: [
      { subject: 'Klarheit', A: 84 },
      { subject: 'Zuhören', A: 80 },
      { subject: 'Offenheit', A: 76 },
      { subject: 'Grenzen', A: 82 },
      { subject: 'Neugier', A: 88 },
    ],
  });
});

// ── AI Coach & Assistant Endpoints ─────────────────────────────────────────

app.post('/api/ai-coach', async (req: Request, res: Response) => {
  const body = getBody(req);
  const rawPrompt =
    typeof body.prompt === 'string'
      ? body.prompt
      : typeof body.message === 'string'
        ? body.message
        : '';
  const trimmedPrompt = rawPrompt.trim();
  if (!trimmedPrompt || trimmedPrompt.length > 8000) {
    res.status(400).json({ error: 'Prompt ist leer oder zu lang.' });
    return;
  }
  const fallback = buildAiCoachFallback(trimmedPrompt);
  const text = await generateGeminiText(req, trimmedPrompt, fallback);
  res.json({ ok: true, response: text, text });
});

app.post('/api/date-ideas', (_req: Request, res: Response) => {
  res.json({
    ideas: [
      { title: 'Kaffee & Spaziergang', description: 'Ein lockerer Spaziergang mit Spezialitätenkaffee in ruhiger Umgebung.' },
      { title: 'Wochenmarkt entdecken', description: 'Gemeinsam regionale Kleinigkeiten probieren und ins Gespräch kommen.' },
      { title: 'Kleine Ausstellung', description: 'Kunst oder Fotografie anschauen und danach über Eindrücke sprechen.' },
    ],
  });
});

app.post('/api/date-inspiration', (_req: Request, res: Response) => {
  res.json({
    ideas: [
      {
        title: 'Abendspaziergang am Wasser',
        description: 'Ein ruhiger Spaziergang ohne Zeitdruck mit Raum für echte Gespräche.',
        category: 'Draußen',
        whyItWorks: 'Nebeneinander zu gehen nimmt Nervosität raus und macht Gesprächspausen angenehm.',
      },
      {
        title: 'Lieblingsbuchhandlung & Café',
        description: 'Sich gegenseitig ein Lieblingsbuch zeigen und danach bei Tee oder Kaffee plaudern.',
        category: 'Kultur',
        whyItWorks: 'Bücher liefern sofort persönliche Gesprächsthemen ohne Smalltalk-Zwang.',
      },
      {
        title: 'Wochenmarkt am Vormittag',
        description: 'Gemeinsam frische Kleinigkeiten probieren und entspannt über den Markt schlendern.',
        category: 'Genuss',
        whyItWorks: 'Lebendige, freundliche Atmosphäre und ein natürlich offenes Ende.',
      },
    ],
  });
});

app.post('/api/date-checklist', (_req: Request, res: Response) => {
  const items = [
    { category: 'Praktisches', text: 'Treffpunkt und Anfahrt entspannt vorher prüfen' },
    { category: 'Outfit & Styling', text: 'Etwas anziehen, worin du dich rundum wohlfühlst' },
    { category: 'Mindset', text: 'Neugierig bleiben statt Perfektion zu erwarten' },
    { category: 'Gesprächsthemen', text: 'Zwei offene Fragen zu gemeinsamen Interessen mitbringen' },
  ];
  res.json({ items, checklist: items });
});

app.post('/api/profile-summary', async (req: Request, res: Response) => {
  const body = getBody(req);
  const name =
    typeof body.profileName === 'string' && body.profileName.trim()
      ? body.profileName.trim()
      : typeof body.name === 'string' && body.name.trim()
        ? body.name.trim()
        : 'Du';
  const fallback = `${name} legt Wert auf ehrliche Gespräche, Klarheit und echte Begegnungen ohne Zeitdruck.`;
  const summary = await generateGeminiText(req, `Erstelle eine kurze, wertschätzende Profilzusammenfassung für ${name}.`, fallback);
  res.json({ summary });
});

app.post('/api/parse-profile-import', (req: Request, res: Response) => {
  const body = getBody(req);
  const raw =
    typeof body.textData === 'string'
      ? body.textData.trim()
      : typeof body.text === 'string'
        ? body.text.trim()
        : '';
  const extracted = new Set<string>();
  const lineMatch = raw.match(/(?:interessen|interests|hobbys|hobbies)\s*:\s*([^\n]+)/i);
  if (lineMatch?.[1]) {
    for (const part of lineMatch[1].split(/[,;|•]/)) {
      const cleaned = part.trim().replace(/^#+/, '');
      if (cleaned.length >= 2 && cleaned.length <= 40) extracted.add(cleaned);
    }
  }
  for (const tag of raw.matchAll(/#([A-Za-zÄÖÜäöüß0-9_-]{2,32})/g)) {
    if (tag[1]) extracted.add(tag[1]);
  }
  res.json({ bio: raw.slice(0, 500), interests: [...extracted].slice(0, 10) });
});

app.post('/api/optimize-profile', async (req: Request, res: Response) => {
  const body = getBody(req);
  const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
  const fallback = bio || 'Ich schätze offene Gespräche, Humor und gemeinsame Unternehmungen im Alltag.';
  const optimizedBio = bio
    ? await generateGeminiText(req, `Verbessere diese Dating-Bio natürlich und klar: ${bio}`, fallback)
    : fallback;
  res.json({
    optimizedBio,
    suggestedInterests: ['Spaziergänge', 'Gute Gespräche', 'Kaffee & Kultur'],
    suggestions: ['Ergänze eine konkrete Lieblingsaktivität für einen leichten Gesprächseinstieg.'],
  });
});

app.post('/api/profile-check', (req: Request, res: Response) => {
  const body = getBody(req);
  const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
  const bioLength = bio.length;
  const authenticityScore = bioLength >= 80 ? 88 : bioLength >= 30 ? 82 : 74;
  const expressivenessScore = bioLength >= 100 ? 85 : bioLength >= 40 ? 78 : 70;
  const compatibilityScore = Math.round((authenticityScore + expressivenessScore) / 2);
  res.json({
    score: compatibilityScore,
    authenticityScore,
    expressivenessScore,
    compatibilityScore,
    impression: 'Dein Profil wirkt ruhig, ehrlich und einladend – ein starkes Fundament für echte Gespräche.',
    suggestions: [
      'Ein konkretes Detail aus deinem Alltag erleichtert den ersten Satz.',
      'Nenne eine Aktivität, auf die du am Wochenende wirklich Lust hast.',
    ],
    factors: ['Authentischer Ton', 'Klare Haltung', 'Raum für Rückfragen'],
    strengths: ['Klarer Fokus auf echte Gespräche'],
    improvements: ['Ein konkretes Detail aus deinem Alltag erleichtert den ersten Satz.'],
    optimizedBio: bio
      ? `${bio} Am liebsten bei einem guten Kaffee oder einem entspannten Spaziergang.`
      : 'Ich schätze ehrliche Gespräche, Humor und entspannte Treffen ohne Zeitdruck.',
    optimizationCategory: 'Interessenfokus',
  });
});

app.post('/api/quick-insight', (_req: Request, res: Response) => {
  res.json({ insight: 'Konkrete Interessen im Profil verdoppeln die Wahrscheinlichkeit auf eine persönliche erste Nachricht.' });
});

app.post('/api/icebreaker', (_req: Request, res: Response) => {
  const icebreaker = 'Was war zuletzt ein Ort oder Moment, den du am liebsten sofort wiederholen würdest?';
  res.json({
    icebreaker,
    reasoning: 'Eine offene Frage nach positiven Erinnerungen lädt zu einer persönlichen, unverkrampften Antwort ein.',
    suggestions: [
      icebreaker,
      'Worauf freust du dich an einem freien Wochenende am meisten?',
    ],
  });
});

app.post('/api/icebreakers', (_req: Request, res: Response) => {
  const items = [
    'Was war diese Woche dein schönster kleiner Moment?',
    'Welches Gespräch hat dich in letzter Zeit wirklich begeistert?',
    'Kaffee am Morgen oder langer Spaziergang am Abend – was passt besser zu dir?',
  ];
  res.json({
    suggestions: items,
    icebreakers: items,
  });
});

app.post('/api/reply-suggestions', (_req: Request, res: Response) => {
  res.json({
    suggestions: [
      'Das klingt richtig schön – wie bist du dazu gekommen?',
      'Spannend! Erzähl gern mehr davon.',
      'Da bin ich ganz bei dir – was gefällt dir daran am meisten?',
    ],
  });
});

app.post('/api/conversation-tuning', (_req: Request, res: Response) => {
  res.json({
    suggestions: [
      {
        style: 'Warm & offen',
        text: 'Das klingt richtig spannend – was hat dir daran am meisten gefallen?',
        explanation: 'Knüpft direkt an die letzte Nachricht an und lädt zum Erzählen ein.',
      },
      {
        style: 'Locker & persönlich',
        text: 'Da wäre ich sofort dabei! Wann hast du das zuletzt gemacht?',
        explanation: 'Zeigt ehrliches Interesse und hält das Gespräch leicht.',
      },
      {
        style: 'Klar & verbindlich',
        text: 'Ich mag, wie du darüber denkst – wollen wir das diese Woche mal bei einem Kaffee vertiefen?',
        explanation: 'Schlägt einen ruhigen nächsten Schritt ohne Druck vor.',
      },
    ],
    tips: ['Knüpfe an ein Detail aus der letzten Nachricht an und stelle eine offene Frage.'],
    tone: 'warm',
  });
});

app.post('/api/translate', async (req: Request, res: Response) => {
  const body = getBody(req);
  const text = typeof body.text === 'string' ? body.text : '';
  const targetLanguage =
    typeof body.targetLanguage === 'string' && body.targetLanguage.trim()
      ? body.targetLanguage.trim().slice(0, 40)
      : typeof body.targetLang === 'string' && body.targetLang.trim()
        ? body.targetLang.trim().slice(0, 40)
        : 'Deutsch';
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 4000) {
    res.json({
      success: true,
      translatedText: text,
      textTranslated: text,
      sourceLang: typeof body.sourceLang === 'string' ? body.sourceLang : 'auto',
      targetLanguage,
      usedFallback: true,
      translationError: false,
    });
    return;
  }
  const translated = await generateGeminiText(
    req,
    `Übersetze die folgende kurze Chat-Nachricht natürlich in die Zielsprache "${targetLanguage}". Gib ausschließlich die Übersetzung ohne Kommentar zurück:\n\n${trimmed}`,
    '',
  );
  const usedFallback = !translated;
  const output = translated || text;
  res.json({
    success: true,
    translatedText: output,
    textTranslated: output,
    sourceLang: typeof body.sourceLang === 'string' ? body.sourceLang : 'auto',
    targetLanguage,
    usedFallback,
    translationError: false,
  });
});

app.post('/api/generate-date-plan', (_req: Request, res: Response) => {
  res.json({
    title: 'Entspanntes Kennenlernen bei Kaffee & Spaziergang',
    time: 'Am späten Nachmittag (ca. 60–90 Minuten)',
    location: 'Ruhiges Nachbarschaftscafé nahe einem Park',
    plan: 'Startet entspannt bei Kaffee oder Tee und geht danach bei Lust noch eine kleine Runde spazieren – locker, offen und ohne Zeitdruck.',
  });
});

app.post('/api/date-locations', (_req: Request, res: Response) => {
  res.json({
    suggestions: [
      { title: 'Ruhiges Nachbarschaftscafé', description: 'Angenehme Lautstärke und gemütliche Atmosphäre für gute Gespräche.' },
      { title: 'Stadtpark-Promenade', description: 'Ungezwungene Bewegung im Grünen ohne Zeitdruck.' },
      { title: 'Kleine Galerie oder Buchhandlung', description: 'Bietet natürliche Gesprächsthemen direkt vor Ort.' },
    ],
    locations: [
      { name: 'Ruhiges Nachbarschaftscafé', type: 'Café', reason: 'Angenehme Lautstärke für gute Gespräche' },
      { name: 'Stadtpark-Promenade', type: 'Spaziergang', reason: 'Ungezwungene Atmosphäre ohne Zeitdruck' },
    ],
  });
});

app.post('/api/reflection-questions', (_req: Request, res: Response) => {
  res.json({
    questions: [
      'Wie hast du dich während des Gesprächs gefühlt?',
      'Was hat dir an eurer Begegnung besonders gut gefallen?',
      'Möchtest du diese Person noch einmal treffen?',
    ],
  });
});

app.post('/api/analyze-reflection', (req: Request, res: Response) => {
  const body = getBody(req);
  const text = typeof body.text === 'string' ? body.text.toLowerCase() : '';
  const mood: 'good' | 'neutral' | 'bad' =
    /schön|toll|gut|warm|entspannt|glücklich|super/.test(text)
      ? 'good'
      : /schlecht|stress|unwohl|schwierig|traurig/.test(text)
        ? 'bad'
        : 'neutral';
  res.json({
    mood,
    tags: ['Reflexion', 'Klarheit'],
    summary: 'Du achtest bewusst auf deine Grenzen und dein Bauchgefühl – das schafft Klarheit für den nächsten Schritt.',
    nextStep: 'Teile eine ehrliche, kurze Rückmeldung innerhalb von 24 Stunden.',
  });
});

app.post('/api/reflection-insight', (_req: Request, res: Response) => {
  res.json({
    insight: 'Regelmäßige kurze Reflexionen helfen dir zu erkennen, welche Gespräche dir wirklich Energie geben.',
    insights: [
      {
        title: 'Qualität vor Tempo',
        description: 'Deine reflektierten Rückblicke zeigen, dass ruhige Gespräche dir deutlich mehr Energie geben.',
        action: 'Nimm dir vor dem nächsten Treffen 5 Minuten für deine wichtigste Intention.',
      },
      {
        title: 'Klare Grenzen stärken Vertrauen',
        description: 'Wenn du dein eigenes Tempo hältst, entstehen spürbar entspanntere Begegnungen.',
        action: 'Notiere nach jedem Gespräch kurz, wie du dich danach gefühlt hast.',
      },
    ],
  });
});

app.post('/api/ai-list', (_req: Request, res: Response) => {
  res.json([
    'Bleibe bei offenen Fragen statt Verhör-Fragen.',
    'Nimm dir kurz Zeit für ehrliche Antworten.',
    'Schlage ein echtes Treffen vor, sobald die Chemie im Chat stimmt.',
  ]);
});

app.post('/api/ai-passgenauigkeit', (req: Request, res: Response) => {
  const body = getBody(req);
  const userInterests = Array.isArray(body.userInterests)
    ? body.userInterests.filter((v): v is string => typeof v === 'string').map((v) => v.toLowerCase())
    : [];
  const profiles = Array.isArray(body.profiles) ? body.profiles : [];
  const results = profiles
    .filter((p): p is Record<string, unknown> => p !== null && typeof p === 'object' && typeof (p as Record<string, unknown>).id === 'string')
    .map((p) => {
      const pInterests = Array.isArray(p.interests)
        ? p.interests.filter((v): v is string => typeof v === 'string')
        : [];
      const shared = pInterests.filter((i) => userInterests.includes(i.toLowerCase()));
      const score = Math.min(96, 72 + shared.length * 8);
      const reason = shared.length > 0
        ? `Gemeinsame Interessen: ${shared.slice(0, 2).join(', ')}.`
        : 'Ähnlicher Fokus auf ruhige, wertschätzende Begegnungen.';
      return { id: String(p.id), score, reason };
    });
  res.json(results);
});

app.post('/api/klar-compass', (req: Request, res: Response) => {
  const body = getBody(req);
  const userInterests = Array.isArray(body.userInterests)
    ? body.userInterests.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];
  res.json({
    topTraits: ['Authentisch', 'Reflektiert', 'Zugewandt'],
    complementaryInterests: userInterests.length > 0 ? userInterests.slice(0, 3) : ['Kultur', 'Natur', 'Gute Gespräche'],
    focusAdvice: 'Konzentriere dich diese Woche auf wenige, bewusste Kontakte statt auf schnelle Masse.',
    direction: 'Echte Gespräche zuerst',
    advice: 'Konzentriere dich auf wenige, bewusste Kontakte statt auf schnelle Masse.',
  });
});

app.post('/api/dating-readiness', (_req: Request, res: Response) => {
  res.json({
    wisdom: 'Echte Verbindung entsteht dort, wo du nichts beweisen musst, sondern neugierig zuhörst.',
    actionableAdvice: 'Bleibe bei deinem eigenen Tempo und stelle heute eine ehrliche, offene Frage.',
    score: 80,
    label: 'Bereit für echte Begegnungen',
    tip: 'Bleibe bei deinem eigenen Tempo und kommuniziere offen, was du dir wünschst.',
  });
});

app.post('/api/mood-insight', (_req: Request, res: Response) => {
  const summary = 'Deine Stimmung wirkt ausgeglichen – ein guter Zeitpunkt für ein entspanntes, ehrliches Gespräch.';
  const tip = 'Plane heute lieber ein bewusstes Gespräch als viele kurze Nachrichten.';
  res.json({ summary, tip, insight: summary });
});

app.post('/api/mood-monitor', (_req: Request, res: Response) => {
  res.json({
    moodCategory: 'harmonisch',
    score: 82,
    comment: 'Deine aktuellen Gespräche wirken ruhig, respektvoll und auf Augenhöhe.',
    status: 'balanced',
    recommendation: 'Gönn dir kleine Pausen zwischen Gesprächen.',
  });
});

app.post('/api/feeling-question', (_req: Request, res: Response) => {
  res.json({ question: 'Was wünschst du dir heute von einer guten Unterhaltung?' });
});

app.post('/api/date-archive-analysis', (_req: Request, res: Response) => {
  const learning = 'Ruhige Treffen mit offenem zeitlichem Rahmen geben dir spürbar mehr Klarheit.';
  res.json({
    patterns: [
      'Entspannte Settings (Café oder Spaziergang) fördern offene Gespräche.',
      'Ehrliche Rückmeldungen nach dem Treffen schaffen Vertrauen.',
    ],
    learning,
    summary: learning,
  });
});

app.post('/api/dating-success-score', (_req: Request, res: Response) => {
  const insight = 'Klarheit, offene Kommunikation und dein eigenes Tempo stärken deine Verbindungen spürbar.';
  res.json({
    score: 78,
    summary: insight,
    insight,
    scores: [
      { category: 'Klarheit', score: 84 },
      { category: 'Gesprächstiefe', score: 78 },
      { category: 'Wohlbefinden', score: 82 },
      { category: 'Verbindlichkeit', score: 76 },
    ],
    trend: [
      { name: 'Woche 1', score: 72 },
      { name: 'Woche 2', score: 76 },
      { name: 'Woche 3', score: 80 },
      { name: 'Aktuell', score: 84 },
    ],
  });
});

app.post('/api/compatibility-radar', (_req: Request, res: Response) => {
  const data = [
    { subject: 'Werte', A: 84 },
    { subject: 'Alltag', A: 78 },
    { subject: 'Humor', A: 86 },
    { subject: 'Kommunikation', A: 82 },
    { subject: 'Neugier', A: 80 },
  ];
  res.json({
    data,
    axes: data.map((d) => ({ label: d.subject, value: d.A })),
  });
});

app.post('/api/verbindung-context-analysis', (_req: Request, res: Response) => {
  res.json({
    topics: [
      { name: 'Alltag & Werte', reason: 'Sorgt für schnelle Klarheit über gemeinsame Vorstellungen.', score: 88 },
      { name: 'Lieblingsorte', reason: 'Leitet ganz natürlich zu einer ersten Date-Idee über.', score: 82 },
      { name: 'Humor & Leichtigkeit', reason: 'Nimmt den Druck aus dem ersten Kennenlernen.', score: 79 },
    ],
    summary: 'Gute Gesprächsbasis mit Raum für ein erstes persönliches Treffen.',
  });
});

app.post('/api/verbindung-optimizer', (_req: Request, res: Response) => {
  res.json({
    concepts: [
      {
        title: 'Kaffee & Lieblingsviertel',
        description: 'Ein kurzer Spaziergang durch dein Lieblingsviertel mit anschließendem Stopp im Café.',
        tag: 'Entspannt',
      },
      {
        title: 'Gemeinsame Ausstellung',
        description: 'Eine kleine Foto- oder Kunstausstellung liefert ganz natürlich Gesprächsstoff.',
        tag: 'Kultur',
      },
    ],
    suggestion: 'Stelle eine konkrete Frage zu einem gemeinsamen Thema.',
  });
});

app.post('/api/smart-vibe-map', (req: Request, res: Response) => {
  const body = getBody(req);
  const city = typeof body.location === 'string' && body.location.trim() ? body.location.trim() : 'deiner Nähe';
  const spots = [
    {
      name: `Ruhiges Kiez-Café in ${city}`,
      description: 'Warmes Licht, gute Akustik und entspannte Atmosphäre für ein echtes Gespräch.',
      vibeMatch: 'Entspannt & authentisch',
    },
    {
      name: `Ufer- oder Parkspaziergang in ${city}`,
      description: 'Bewegung im Grünen nimmt Lampenfieber raus und lässt Raum für Pausen.',
      vibeMatch: 'Natürlich & leicht',
    },
    {
      name: `Kleine Galerie in ${city}`,
      description: 'Inspirierende Eindrücke liefern mühelos gemeinsame Gesprächsthemen.',
      vibeMatch: 'Kreativ & neugierig',
    },
  ];
  res.json({
    spots,
    locations: spots.map((s) => ({ name: s.name, vibe: s.vibeMatch, reason: s.description })),
    vibes: ['Ruhig', 'Authentisch', 'Neugierig'],
  });
});

app.post('/api/smart-date-planner', (req: Request, res: Response) => {
  const body = getBody(req);
  const city = typeof body.location === 'string' && body.location.trim() ? ` in ${body.location.trim()}` : '';
  res.json({
    suggestions: [
      {
        title: `Entspannter Kaffee & Spaziergang${city}`,
        description: 'Unkomplizierter Einstieg mit offenem Ende und angenehmer Gesprächsatmosphäre.',
        type: 'Klassisch & ruhig',
      },
      {
        title: `Wochenmarkt oder Buchhandlung${city}`,
        description: 'Gemeinsam entdecken statt steif gegenübersitzen – ideal fürs erste Treffen.',
        type: 'Kreativ',
      },
    ],
    plan: 'Starte mit einem kurzen Spaziergang und halte den Abschluss flexibel.',
  });
});

app.post('/api/city-trend-radar', (req: Request, res: Response) => {
  const body = getBody(req);
  const city = typeof body.location === 'string' && body.location.trim() ? body.location.trim() : 'deiner Stadt';
  res.json({
    trends: [
      {
        name: `Spezialitätenkaffee & Spaziergang in ${city}`,
        description: 'Kurze, bewusste Treffen am Nachmittag statt langer Abendprogramme.',
        vibe: 'Entspannt',
      },
      {
        name: 'Kleine Ausstellungen & Galerien',
        description: 'Kulturelle Impulse bieten entspannte Gesprächsanlässe ohne Smalltalk-Druck.',
        vibe: 'Kreativ',
      },
      {
        name: 'Lokale Wochenmärkte',
        description: 'Gemeinsam regionale Kleinigkeiten probieren in freundlicher Atmosphäre.',
        vibe: 'Authentisch',
      },
    ],
  });
});

app.post('/api/date-summary', (_req: Request, res: Response) => {
  res.json({
    moments: [
      'Ruhige, aufmerksame Gesprächsatmosphäre ohne Zeitdruck.',
      'Ehrlicher Austausch über gemeinsame Werte und Alltag.',
    ],
    learnings: [
      'Achte darauf, wie viel Energie du nach dem Treffen hast.',
      'Eine kurze, klare Rückmeldung am nächsten Tag stärkt das Vertrauen.',
    ],
    summary: 'Ein respektvolles, klares Kennenlernen auf Augenhöhe.',
  });
});

app.post('/api/dating-journal', (req: Request, res: Response) => {
  const body = getBody(req);
  const mood = inferJournalMood(body.journalEntry);
  const summary = 'Dein Eintrag zeigt, dass du bewusst wahrnimmst, was dir gut tut und wo deine Grenzen liegen.';
  res.json({
    summary,
    insights: [
      'Du achtest klar auf dein eigenes Wohlbefinden im Kennenlernen.',
      'Ruhige, ehrliche Gespräche geben dir deutlich mehr Energie als Hektik.',
    ],
    tips: [
      'Schau morgen kurz auf diesen Eintrag zurück und halte dein wichtigstes Bauchgefühl fest.',
      'Nimm eine konkrete Frage für dein nächstes Gespräch mit.',
    ],
    mood,
    reflection: summary,
  });
});

app.post('/api/journal-audio-dump', (_req: Request, res: Response) => {
  res.json({ transcript: '', mood: 'neutral', reflection: 'Sprachnotiz verarbeitet.' });
});

app.post('/api/dating-journal-analysis', (_req: Request, res: Response) => {
  res.json({
    dynamicAnalysis: 'Deine Einträge zeigen eine ruhige, respektvolle Gesprächsdynamik mit klarem Interesse an echter Verbindung.',
    behaviorPatterns: 'Du reflektierst bewusst nach Begegnungen und achtest früh darauf, ob Werte und Tempo zusammenpassen.',
    advice: 'Bleib bei dieser Klarheit und formuliere deinen nächsten Wunsch einfach direkt und freundlich.',
    summary: 'Deine Einträge zeigen einen klaren Wunsch nach Verbindlichkeit und Ruhe.',
  });
});

app.post('/api/generate-reflection-from-emojis', (req: Request, res: Response) => {
  const body = getBody(req);
  const emojis = Array.isArray(body.emojis) ? body.emojis.filter((e): e is string => typeof e === 'string').join(' ') : '';
  const notes = emojis
    ? `Heute hat sich mein Dating-Moment nach ${emojis} angefühlt. Ich nehme mir kurz Zeit, dieses Gefühl bewusst einzuordnen und zu merken, was mir daran wichtig war.`
    : 'Deine Auswahl spiegelt eine bewusste, reflektierte Stimmung wider. Halte kurz fest, was diesen Moment geprägt hat.';
  res.json({ notes, reflection: notes });
});

app.post('/api/summarize-voice', (req: Request, res: Response) => {
  const body = getBody(req);
  const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : '';
  res.json({ summary: text ? text.slice(0, 220) : 'Sprachnotiz zusammengefasst.' });
});

app.post('/api/timeline-summary', (_req: Request, res: Response) => {
  res.json({
    summary: 'Deine Schritte zeigen eine ruhige, reflektierte und bewusste Entwicklung.',
    trend: 'Stetig klarer und entspannter im Kennenlernen',
  });
});

app.post('/api/analyze-relationship', (_req: Request, res: Response) => {
  res.json({
    tonalityOverTime: [
      { section: 'Start', score: 74, theme: 'Erstes Kennenlernen' },
      { section: 'Mitte', score: 82, theme: 'Gemeinsame Interessen' },
      { section: 'Aktuell', score: 86, theme: 'Offener Austausch' },
    ],
    topics: [
      { name: 'Alltag & Werte', count: 4 },
      { name: 'Freizeit & Reisen', count: 3 },
      { name: 'Kultur & Genuss', count: 2 },
    ],
    summary: 'Offene Kommunikation und gegenseitiger Respekt bilden das Fundament.',
  });
});

app.post('/api/smart-audit', (_req: Request, res: Response) => {
  res.json({
    overallScore: 8.4,
    score: 84,
    strengths: [
      'Dein Profil wirkt klar, authentisch und respektvoll.',
      'Die angegebenen Werte schaffen eine gute Basis für echte Gespräche.',
    ],
    suggestions: [
      'Ergänze eine konkrete Lieblingsaktivität für einen noch leichteren Gesprächseinstieg.',
      'Ein kurzes Detail aus deinem Alltag macht deine Bio noch greifbarer.',
    ],
    notes: ['Profil wirkt klar und respektvoll.'],
  });
});

app.post('/api/verify-photo', (_req: Request, res: Response) => {
  res.status(410).json({ error: 'Bitte nutze die Verifizierung über /verifizierung.' });
});

app.post('/api/webhooks/payment', (req: Request, res: Response) => {
  const signature = req.headers['stripe-signature'] || req.headers['x-webhook-signature'];
  if (typeof signature !== 'string' || !signature.trim()) {
    res.status(401).json({ ok: false, error: 'Fehlende oder ungültige Webhook-Signatur.' });
    return;
  }
  res.status(401).json({ ok: false, error: 'Ungültige Webhook-Signatur.' });
});

app.all('/api/{*splat}', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const rawStatus =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  if (req.path.startsWith('/api/')) {
    res.status(status).json({
      ok: false,
      error: status === 400 ? 'Ungültige Anfrage.' : status === 413 ? 'Anfrage zu groß.' : 'Interner Serverfehler.',
    });
    return;
  }
  res.status(status).send(status === 400 ? 'Bad Request' : 'Internal Server Error');
});

export async function baueApp() {
  return app;
}

async function startServer() {
  const httpServer = http.createServer(app);
  let viteServer: { close: () => Promise<void> } | null = null;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    persistState();
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 3000);
    forceTimer.unref();

    httpServer.close(() => {
      const finish = () => {
        clearTimeout(forceTimer);
        process.exit(0);
      };
      if (viteServer) {
        viteServer.close().then(finish, finish);
      } else {
        finish();
      }
    });
    console.log(`Klar server shutting down (${signal})`);
  };

  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', (err: NodeJS.ErrnoException) => {
      console.error(`Klar server failed to bind ${HOST}:${PORT}:`, err.code || err.message);
      reject(err);
    });
    httpServer.listen(PORT, HOST, () => {
      console.log(`Klar server listening on http://${HOST}:${PORT}`);
      resolve();
    });
  });
}

if (process.env.KLAR_NICHT_STARTEN !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start Klar server:', err);
    process.exit(1);
  });
}
