import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EINWILLIGUNG_VERSION,
  buildAiCoachFallback,
  deserializeRuntimeState,
  einwilligungGueltig,
  extractUidFromBearerHeader,
  inferJournalMood,
  isAdultFromBirthdate,
  resolveServerBindConfig,
  serializeRuntimeState,
  zweckErlaubt,
} from './pure.ts';

test('isAdultFromBirthdate enforces 18+ boundary accurately', () => {
  const ref = new Date('2026-09-15T12:00:00.000Z');
  assert.equal(isAdultFromBirthdate('2008-09-15', ref), true);
  assert.equal(isAdultFromBirthdate('2008-09-16', ref), false);
  assert.equal(isAdultFromBirthdate('1990-01-01', ref), true);
  assert.equal(isAdultFromBirthdate('2026-02-30', ref), false);
  assert.equal(isAdultFromBirthdate('not-a-date', ref), false);
});

test('einwilligungGueltig validates version, revocation, and necessary flag', () => {
  assert.equal(
    einwilligungGueltig({ version: EINWILLIGUNG_VERSION, zwecke: { notwendig: true } }),
    true,
  );
  assert.equal(
    einwilligungGueltig({ version: 0, zwecke: { notwendig: true } }),
    false,
  );
  assert.equal(
    einwilligungGueltig({
      version: EINWILLIGUNG_VERSION,
      widerrufenAm: '2026-09-01T00:00:00.000Z',
      zwecke: { notwendig: true },
    }),
    false,
  );
  assert.equal(einwilligungGueltig(null), false);
});

test('zweckErlaubt allows notwendig and respects optional flags', () => {
  assert.equal(zweckErlaubt(null, 'notwendig'), true);
  assert.equal(zweckErlaubt(null, 'ki_auswertung'), false);
  assert.equal(
    zweckErlaubt({ version: 1, zwecke: { notwendig: true, ki_auswertung: true } }, 'ki_auswertung'),
    true,
  );
  assert.equal(
    zweckErlaubt(
      { version: 1, widerrufenAm: '2026-09-01T00:00:00.000Z', zwecke: { ki_auswertung: true } },
      'ki_auswertung',
    ),
    false,
  );
});

test('extractUidFromBearerHeader extracts user_id or sub from JWT payload safely', () => {
  const encodePart = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const header = encodePart({ alg: 'RS256', typ: 'JWT' });
  const payloadUserId = encodePart({ user_id: 'uid-alice-123', sub: 'uid-alice-123' });
  const payloadSubOnly = encodePart({ sub: 'uid-bob-456' });

  assert.equal(extractUidFromBearerHeader(`Bearer ${header}.${payloadUserId}.sig`), 'uid-alice-123');
  assert.equal(extractUidFromBearerHeader(`Bearer ${header}.${payloadSubOnly}.sig`), 'uid-bob-456');
  assert.equal(extractUidFromBearerHeader('Bearer invalid'), null);
  assert.equal(extractUidFromBearerHeader(undefined), null);
});

test('inferJournalMood maps entries to the client mood enum contract', () => {
  assert.equal(inferJournalMood('Das Date war super entspannt und wir haben viel gelacht.'), 'positive');
  assert.equal(inferJournalMood('Es war ziemlich anstrengend und ich fühlte mich unwohl.'), 'negative');
  assert.equal(inferJournalMood('Wir haben einen Kaffee getrunken und kurz gesprochen.'), 'neutral');
  assert.equal(inferJournalMood(null), 'neutral');
});

test('buildAiCoachFallback returns valid schema JSON for structured prompts and prose otherwise', () => {
  const dateIdeas = JSON.parse(
    buildAiCoachFallback('Erstelle 3 Vorschläge als JSON-Liste mit "title", "description" und "time".'),
  );
  assert.equal(Array.isArray(dateIdeas), true);
  assert.equal(dateIdeas.length, 3);
  assert.equal(typeof dateIdeas[0].title, 'string');
  assert.equal(typeof dateIdeas[0].description, 'string');
  assert.equal(typeof dateIdeas[0].time, 'string');

  const smartDates = JSON.parse(
    buildAiCoachFallback('Extrahiere "date", "time", "idea", "confidence" als JSON-Liste.'),
  );
  assert.deepEqual(smartDates, []);

  const prepTopics = JSON.parse(
    buildAiCoachFallback('Generiere 4 Gesprächsaufhänger. Gib nur ein JSON-Array mit Strings zurück.'),
  );
  assert.equal(Array.isArray(prepTopics), true);
  assert.equal(prepTopics.length, 4);

  const reflection = JSON.parse(
    buildAiCoachFallback('Gib JSON mit "emotionalTone" und "insight" zurück.'),
  );
  assert.equal(typeof reflection.emotionalTone, 'string');
  assert.equal(typeof reflection.insight, 'string');

  const resume = JSON.parse(
    buildAiCoachFallback('JSON mit "tagline", "personalityTraits", "funFacts", "milestoneSummary".'),
  );
  assert.equal(typeof resume.tagline, 'string');
  assert.equal(Array.isArray(resume.personalityTraits), true);
  assert.equal(Array.isArray(resume.funFacts), true);

  const tag = buildAiCoachFallback('Extrahiere genau EINE kurze Eigenschaft. Antworte NUR mit diesem einen Wort oder dieser kurzen Phrase.');
  assert.equal(tag.length < 20, true);

  const prose = buildAiCoachFallback('Gib mir einen Tipp für das erste Date.');
  assert.equal(prose.includes('authentisch'), true);

  const roleplayStart = buildAiCoachFallback(
    'Simuliere ein Dating-Rollenspiel. Szenario: Lass uns ein erstes Date simulieren. Beginne das Gespräch im Café.',
  );
  const roleplayReply = buildAiCoachFallback(
    'Wir sind in einem Dating-Rollenspiel.\nBisheriger Verlauf:\nDu: Hi!\nIch: Hallo!\n\nAntworte als mein Date.',
  );
  assert.notEqual(roleplayStart, prose);
  assert.notEqual(roleplayReply, roleplayStart);
});

test('serializeRuntimeState and deserializeRuntimeState round-trip sessions safely and reject corrupt data', () => {
  const sessions = new Map([
    [
      'uid-1',
      {
        isAdult: true,
        geburtsdatum: '1994-05-10',
        einwilligung: {
          version: 1,
          erteiltAm: '2026-12-09T10:00:00.000Z',
          zwecke: { notwendig: true, ki_auswertung: true, fehlerberichte: false, produktanalyse: false },
          evidenceId: 'ev-1',
        },
        partnerConsent: true,
        language: 'de',
        contactsUsed: 2,
        contactedUids: new Set(['u-a', 'u-b']),
        datePlans: [{ id: 'plan-1', title: 'Kaffee' }],
        dateAvailability: [{ id: 'av-1', startsAt: '2026-12-10T18:00:00.000Z' }],
        datePrepChecklist: { outfit: true, topic: false },
        gateAnswers: new Map([['demo-1', ['Antwort 1', 'Antwort 2']]]),
        chatMessages: new Map([['demo-1', [{ id: 'm1', role: 'user', text: 'Hallo', createdAt: '2026-12-09T10:05:00.000Z' }]]]),
        acknowledgedLegalUpdateIds: new Set(['legal-1']),
        foundingMemberRank: 43,
      },
    ],
  ]);

  const json = serializeRuntimeState({
    sessions,
    complianceAuditRecords: [{ kind: 'cancel', auditId: 'KLAR-K-1234' }],
    foundingCounter: 43,
  });
  const restored = deserializeRuntimeState(json);
  assert.equal(restored.foundingCounter, 43);
  assert.equal(restored.complianceAuditRecords.length, 1);
  const u1 = restored.sessions.get('uid-1');
  assert.ok(u1);
  assert.equal(u1.isAdult, true);
  assert.equal(u1.geburtsdatum, '1994-05-10');
  assert.deepEqual([...u1.contactedUids], ['u-a', 'u-b']);
  assert.deepEqual(u1.gateAnswers.get('demo-1'), ['Antwort 1', 'Antwort 2']);
  assert.equal(u1.chatMessages.get('demo-1')?.length, 1);
  assert.equal(u1.datePrepChecklist.outfit, true);
  assert.equal(u1.foundingMemberRank, 43);

  const corrupt = deserializeRuntimeState('{invalid json');
  assert.equal(corrupt.sessions.size, 0);
  assert.equal(corrupt.foundingCounter, 42);

  const polluted = deserializeRuntimeState(
    '{"version":1,"foundingCounter":50,"sessions":{"__proto__":{"isAdult":true},"safe":{"isAdult":true,"datePrepChecklist":{"__proto__":true,"ok":true}}}}',
  );
  assert.equal(polluted.sessions.has('__proto__'), false);
  assert.equal(polluted.sessions.get('safe')?.isAdult, true);
  assert.equal(Object.prototype.hasOwnProperty.call(polluted.sessions.get('safe')?.datePrepChecklist ?? {}, '__proto__'), false);
  assert.equal(polluted.sessions.get('safe')?.datePrepChecklist.ok, true);
});

test('resolveServerBindConfig honors CLI flags, env fallbacks, and rejects invalid ports', () => {
  assert.deepEqual(
    resolveServerBindConfig(['--port', '4100', '--host', '127.0.0.1'], { PORT: '8080', DEFAULT_APP_PORT: '3000' }),
    { port: 4100, host: '127.0.0.1' },
  );
  assert.deepEqual(
    resolveServerBindConfig(['--port=5123', '--host=0.0.0.0'], {}),
    { port: 5123, host: '0.0.0.0' },
  );
  assert.deepEqual(
    resolveServerBindConfig([], { NODE_ENV: 'production', PORT: '8080', DEFAULT_APP_PORT: '3000' }),
    { port: 8080, host: '0.0.0.0' },
  );
  assert.deepEqual(
    resolveServerBindConfig([], { NODE_ENV: 'development', PORT: '8080', DEFAULT_APP_PORT: '3000' }),
    { port: 3000, host: '0.0.0.0' },
  );
  assert.deepEqual(
    resolveServerBindConfig(['--port', '99999', '--host', '-bad'], { PORT: 'notanumber', DEFAULT_APP_PORT: '3001' }),
    { port: 3001, host: '0.0.0.0' },
  );
  assert.deepEqual(resolveServerBindConfig([], {}), { port: 3000, host: '0.0.0.0' });
});


