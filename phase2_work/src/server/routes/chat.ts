import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { distributedRateLimit } from '../distributedRateLimiter';
import type { DocumentReference, Firestore, QuerySnapshot, Transaction } from 'firebase-admin/firestore';
import { getDb } from '../db';
import { currentUserId } from '../authorization';
import { rejectGuestMiddleware } from '../gastrechte';
import { ChatAccessError, readChatAccess, validDocumentId } from '../chatAccess';
import { handleSendMessage } from '../messages';
import { handleGateAnswer, handleGateStatus } from '../gate';
import { toPublicProfile } from '../platform/launchPlatform';

const CHAT_MESSAGE_RATE_LIMIT_COLLECTION = 'chat_message_rate_limits';
const CHAT_MESSAGE_RATE_LIMIT_WINDOW_MS = 60_000;
const CHAT_MESSAGE_RATE_LIMIT_MAX = 20;
const CHAT_GATE_ANSWER_RATE_LIMIT_COLLECTION = 'chat_gate_answer_rate_limits';
const CHAT_GATE_ANSWER_RATE_LIMIT_WINDOW_MS = 60_000;
const CHAT_GATE_ANSWER_RATE_LIMIT_MAX = 10;

async function loadChatListAccess(db: Firestore, snapshot: QuerySnapshot, uid: string) {
  type Entry = { docId: string; data: Record<string, unknown>; recipientId: string };
  const entries: Entry[] = [];

  for (const doc of snapshot.docs) {
    const data = doc.data();
    const participants = data.participants;
    if (!Array.isArray(participants) || participants.length !== 2
      || participants[0] === participants[1]
      || !participants.every(validDocumentId)
      || !participants.includes(uid)) continue;
    const recipientId = participants.find((participant: string) => participant !== uid);
    if (!recipientId) continue;
    entries.push({ docId: doc.id, data, recipientId });
  }

  if (!entries.length) return [];
  const references = new Map<string, DocumentReference>();
  const addRef = (ref: DocumentReference) => references.set(ref.path, ref);
  const chatRefs = new Map(snapshot.docs.map(doc => [doc.id, doc.ref] as const));
  for (const ref of chatRefs.values()) addRef(ref);

  const ownDeletionRef = db.collection('account_deletions').doc(uid);
  addRef(ownDeletionRef);

  const profileRefs = new Map<string, DocumentReference>();
  const accountRefs = new Map<string, DocumentReference>();
  for (const entry of entries) {
    addRef(db.collection('blocks').doc(`${uid}_${entry.recipientId}`));
    addRef(db.collection('blocks').doc(`${entry.recipientId}_${uid}`));
    addRef(db.collection('account_deletions').doc(entry.recipientId));
    const profileRef = db.collection('public_profiles').doc(entry.recipientId);
    const accountRef = db.collection('users').doc(entry.recipientId);
    addRef(profileRef);
    addRef(accountRef);
    profileRefs.set(entry.recipientId, profileRef);
    accountRefs.set(entry.recipientId, accountRef);
  }

  return db.runTransaction(async tx => {
    const snapshots = await tx.getAll(...references.values());
    const byPath = new Map(snapshots.map(item => [item.ref.path, item]));
    if (byPath.get(ownDeletionRef.path)?.exists) return [];

    return entries.map(entry => {
      const chatSnapshot = byPath.get(chatRefs.get(entry.docId)!.path);
      const chatData = chatSnapshot?.exists ? chatSnapshot.data() : undefined;
      const participants = chatData?.participants;
      const currentRecipientId = Array.isArray(participants) && participants.length === 2
        && participants.every(validDocumentId) && participants.includes(uid)
        ? participants.find((participant: string) => participant !== uid)
        : undefined;
      if (!chatSnapshot?.exists || !currentRecipientId || currentRecipientId !== entry.recipientId) return null;

      const blockA = byPath.get(db.collection('blocks').doc(`${uid}_${entry.recipientId}`).path);
      const blockB = byPath.get(db.collection('blocks').doc(`${entry.recipientId}_${uid}`).path);
      const ownRecipientDeletion = byPath.get(db.collection('account_deletions').doc(entry.recipientId).path);
      const recipientAccount = byPath.get(accountRefs.get(entry.recipientId)!.path);
      if (blockA?.exists || blockB?.exists || !ownRecipientDeletion || ownRecipientDeletion.exists || !recipientAccount?.exists) return null;

      const profile = byPath.get(profileRefs.get(entry.recipientId)!.path);
      if (profile?.exists && profile.data()?.isExample === true) return null;
      return {
        ...chatData,
        id: entry.docId,
        profile: profile?.exists ? toPublicProfile(entry.recipientId, profile.data()!, {
          accountState: recipientAccount.data() ?? {},
          deletionBarrierExists: ownRecipientDeletion.exists,
        }) : null,
      };
    }).filter((chat): chat is NonNullable<typeof chat> => chat !== null);
  });
}

export function createChatRouter() {
  const router = Router({ caseSensitive: true, strict: true });
  const messageSendLimiter = distributedRateLimit({
    collection: CHAT_MESSAGE_RATE_LIMIT_COLLECTION,
    windowMs: CHAT_MESSAGE_RATE_LIMIT_WINDOW_MS,
    limit: CHAT_MESSAGE_RATE_LIMIT_MAX,
    keyGenerator: req => currentUserId(req) ?? '',
    message: { error: 'Zu viele Nachrichten. Bitte kurz warten.' },
  });
  const gateAnswerLimiter = distributedRateLimit({
    collection: CHAT_GATE_ANSWER_RATE_LIMIT_COLLECTION,
    windowMs: CHAT_GATE_ANSWER_RATE_LIMIT_WINDOW_MS,
    limit: CHAT_GATE_ANSWER_RATE_LIMIT_MAX,
    keyGenerator: req => currentUserId(req) ?? '',
    message: { error: 'Zu viele Gate-Antworten. Bitte kurz warten.' },
  });
  const chatListReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    keyGenerator: (req) => currentUserId(req) ?? ipKeyGenerator(req.ip ?? ''),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Zu viele Gesprächsabfragen. Bitte kurz warten.' },
  });
  const chatDetailReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    keyGenerator: (req) => currentUserId(req) ?? ipKeyGenerator(req.ip ?? ''),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Zu viele Gesprächsabfragen. Bitte kurz warten.' },
  });
  const markReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    keyGenerator: (req) => currentUserId(req) ?? ipKeyGenerator(req.ip ?? ''),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Zu viele Lesebestätigungen. Bitte kurz warten.' },
  });
  router.get('/gate/status', handleGateStatus);
  router.post('/gate/answer', rejectGuestMiddleware, gateAnswerLimiter, handleGateAnswer);
  router.post('/messages/send', messageSendLimiter, handleSendMessage);
  router.post('/messages/send-audio', (_req, res) => res.status(501).json({ error: 'Sprachnachrichten sind noch nicht verfügbar. Bitte eine Textnachricht senden.' }));
  router.get('/chats', chatListReadLimiter, async (req, res) => {
    const uid = currentUserId(req);
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });
    try {
      const db = getDb() as Firestore;
      const snapshot = await db.collection('chats').where('participants', 'array-contains', uid).limit(50).get();
      const chats = await loadChatListAccess(db, snapshot, uid);
      return res.json({ chats });
    } catch { return res.status(503).json({ error: 'Gespräche konnten nicht geladen werden.' }); }
  });
  router.get('/chats/:chatId', chatDetailReadLimiter, async (req, res) => {
    const uid = currentUserId(req);
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });
    try {
      const db = getDb() as Firestore;
      const access = await db.runTransaction(tx => readChatAccess(db, tx, String(req.params.chatId ?? ''), uid));
      const profile = await db.collection('public_profiles').doc(access.recipientId).get();
      if (profile.exists && profile.data()?.isExample === true) return res.status(404).json({ error: 'Beispielprofile sind nicht erreichbar.' });
      return res.json({ profile: profile.exists ? toPublicProfile(access.recipientId, profile.data()!, {
        accountState: access.recipientAccountState,
        deletionBarrierExists: access.recipientDeletionBarrierExists,
      }) : null });
    } catch (error) {
      if (error instanceof ChatAccessError) return res.status(error.status).json({ error: error.message });
      return res.status(503).json({ error: 'Gespräch konnte nicht geladen werden.' });
    }
  });
  router.post('/messages/mark-read', markReadLimiter, async (req, res) => {
    const uid = currentUserId(req);
    if (!uid) return res.status(401).json({ error: 'Unauthorized' });
    const { chatId, messageIds } = req.body ?? {};
    if (!validDocumentId(chatId) || !Array.isArray(messageIds) || messageIds.length > 100 || !messageIds.every(validDocumentId)) return res.status(400).json({ error: 'Ungültige Lesebestätigung.' });
    try {
      const db = getDb() as Firestore;
      await db.runTransaction(async (tx: Transaction) => {
        const access = await readChatAccess(db, tx, chatId, uid, true);
        const refs = [...new Set<string>(messageIds)].map(id => access.ref.collection('messages').doc(id));
        const messages = refs.length ? await tx.getAll(...refs) : [];
        for (const message of messages) if (message.exists && message.data()?.senderId === access.recipientId) tx.update(message.ref, { isRead: true });
      });
      return res.json({ success: true });
    } catch (error) {
      if (error instanceof ChatAccessError) return res.status(error.status).json({ error: error.message });
      return res.status(503).json({ error: 'Lesebestätigung konnte nicht gespeichert werden.' });
    }
  });
  return router;
}
