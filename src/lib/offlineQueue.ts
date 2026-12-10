import { klarStorage, getUserStorageItem, setUserStorageItem, removeUserStorageItem } from '../lib/userScopedStorage';
import { queueItemById, queueItemsForOwner } from './offlineQueueIndexedReads';
import { isAcknowledgedOfflineWrite } from './offlineDeliveryReceipt';
export const OFFLINE_REPLAY_CANCEL_EVENT = 'klar:offline-replay-cancel';
const DB_NAME = "klar_offline_queue_db";
const IDBKeyRange = globalThis.IDBKeyRange;
const STORE_NAME = "pending_writes";
const MAX_ATTEMPTS = 5;
const MAX_ITEMS_PER_USER = 100;

export interface PendingQueueItem {
  id: string;
  ownerUid: string;
  url: "/api/messages/send" | "/api/checklists/date_prep";
  method: "POST" | "PUT";
  payload: { chatId: string; text: string; clientMessageId: string } | { checklist: Record<string, boolean> };
  queuedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status?: 'pending' | 'dead_letter';
  lastError?: string;
  deadLetteredAt?: number;
}

export interface QueuedAction {
  id: string;
  type: 'SEND_MESSAGE';
  payload: {
    chatId: string;
    text: string;
    clientMessageId: string;
    uid: string;
  };
  timestamp: number;
  status: 'pending' | 'syncing' | 'failed' | 'success' | 'dead_letter';
  retryCount: number;
  lastError?: string;
}

export interface SyncLogEntry {
  ownerUid: string;
  timestamp: string;
  action: string;
  status: 'pending' | 'success' | 'failed';
  type?: string;
  latencyMs?: number;
  details?: string;
}

let memoryQueue: QueuedAction[] = [];
let memorySyncLogs: SyncLogEntry[] = [];

function getIndexedDbFactory(): IDBFactory | null {
  try {
    return typeof indexedDB !== 'undefined' ? indexedDB : null;
  } catch {
    return null;
  }
}

function isIndexedDbUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return (
    message === 'indexeddb_unavailable' ||
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'NotAllowedError'
  );
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const factory = getIndexedDbFactory();
    if (!factory) {
      return reject(new Error('indexeddb_unavailable'));
    }
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, 3);
    } catch (error) {
      return reject(error);
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.objectStoreNames.contains(STORE_NAME)
        ? request.transaction!.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: "id" });
      if (!store.indexNames.contains("ownerUid")) store.createIndex("ownerUid", "ownerUid", { unique: false });
      if (!store.indexNames.contains("queuedAt")) store.createIndex("queuedAt", "queuedAt", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function generateQueueId(ownerUid: string, clientMessageId: string): string {
  return `message:${ownerUid}:${clientMessageId}`;
}

export const DATE_PREP_CHECKLIST_DEFAULTS: Record<string, boolean> = {
  location: false, battery: false, trustedPerson: false, money: false,
  outfit_comfort: false, outfit_weather: false, outfit_ready: false,
  mindset: false, boundaries: false, authenticity: false, curiosity: false, openMind: false,
  topics_hobbies: false, topics_questions: false, topics_no_ex: false,
};

function generateChecklistQueueId(ownerUid: string): string {
  return `checklist:date_prep:${ownerUid}`;
}

export async function loadQueuedDatePrepChecklist(ownerUid: string): Promise<Record<string, boolean> | null> {
  if (!ownerUid || !getIndexedDbFactory()) return null;
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch {
    return null;
  }
  try {
    const candidate = await queueItemById<PendingQueueItem>(db, STORE_NAME, generateChecklistQueueId(ownerUid));
    const item = candidate?.ownerUid === ownerUid ? candidate : undefined;
    const payload = item?.payload;
    if (!payload || !('checklist' in payload) || !payload.checklist || typeof payload.checklist !== 'object') return null;
    return { ...DATE_PREP_CHECKLIST_DEFAULTS, ...(payload.checklist as Record<string, boolean>) };
  } finally { db.close(); }
}

export async function enqueueDatePrepChecklist(ownerUid: string, checklist: Record<string, boolean>, now = Date.now()): Promise<void> {
  if (!ownerUid) throw new Error('invalid_checklist_owner');
  const normalized = Object.fromEntries(Object.entries({ ...DATE_PREP_CHECKLIST_DEFAULTS, ...checklist }).map(([key, value]) => [key, value === true]));
  const db = await openDatabase();
  try {
    await putItem(db, { id: generateChecklistQueueId(ownerUid), ownerUid, url: '/api/checklists/date_prep', method: 'PUT', payload: { checklist: normalized }, queuedAt: now, attempts: 0, nextAttemptAt: 0 });
  } finally { db.close(); }
}

export async function flushDatePrepChecklist(options: { ownerUid: string; token: string; fetcher?: typeof fetch; now?: number }): Promise<{ synced: boolean; remaining: boolean }> {
  if (!options.ownerUid || !options.token) return { synced: false, remaining: false };
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now();
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (error) {
    if (isIndexedDbUnavailableError(error)) return { synced: false, remaining: false };
    throw error;
  }
  try {
    const candidate = await queueItemById<PendingQueueItem>(db, STORE_NAME, generateChecklistQueueId(options.ownerUid));
    const item = candidate?.ownerUid === options.ownerUid ? candidate : undefined;
    if (!item || item.nextAttemptAt > now || !('checklist' in item.payload)) return { synced: false, remaining: Boolean(item) };
    try {
      const res = await fetcher(item.url, { method: item.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.token}` }, body: JSON.stringify(item.payload) });
      if (res.ok) { await deleteItem(db, item.id); return { synced: true, remaining: false }; }
    } catch { /* retry with backoff below */ }
    const attempts = item.attempts + 1;
    await putItem(db, { ...item, attempts, nextAttemptAt: now + retryDelayMs(attempts) });
    return { synced: false, remaining: true };
  } finally { db.close(); }
}

export function validMessagePayload(value: { chatId: unknown; text: unknown; clientMessageId: unknown }): boolean {
  return typeof value.chatId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.chatId)
    && typeof value.text === 'string' && !!value.text.trim() && value.text.length <= 4000
    && typeof value.clientMessageId === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(value.clientMessageId);
}

function request<T>(factory: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = factory();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}



function transactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb_transaction_aborted'));
  });
}

async function putItem(db: IDBDatabase, item: PendingQueueItem): Promise<void> {
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put(item);
  await transactionComplete(tx);
}

async function deleteItem(db: IDBDatabase, id: string): Promise<void> {
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete(id);
  await transactionComplete(tx);
}

export function retryDelayMs(attempts: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, attempts - 1));
}

export async function clearQueueForUser(ownerUid: string): Promise<void> {
  if (!ownerUid) return;
  memoryQueue = memoryQueue.filter((item) => item.payload.uid !== ownerUid);
  memorySyncLogs = memorySyncLogs.filter(entry => entry.ownerUid !== ownerUid);
  removeUserStorageItem('klar_sync_logs', ownerUid);
  if (getIndexedDbFactory()) {
    await clearOfflineQueueForUser(ownerUid).catch(() => undefined);
  }
}

function requireLegacyQueueOwner(ownerUid: string): void {
  if (typeof ownerUid !== 'string' || !ownerUid.trim()) {
    throw new Error('legacy_queue_owner_required');
  }
}

export async function enqueueChatMessage(
  chatId: string,
  text: string,
  clientMessageId: string,
  uid: string
): Promise<QueuedAction> {
  requireLegacyQueueOwner(uid);
  if (!validMessagePayload({ chatId, text, clientMessageId })) {
    throw new Error('invalid_legacy_offline_message');
  }
  const existing = memoryQueue.find(
    (item) => item.payload.uid === uid && item.payload.clientMessageId === clientMessageId
  );
  if (existing) return existing;

  if (memoryQueue.filter(item => item.payload.uid === uid).length >= MAX_ITEMS_PER_USER) {
    throw new Error('offline_queue_full');
  }
  const action: QueuedAction = {
    id: `message:${uid}:${clientMessageId}`,
    type: 'SEND_MESSAGE',
    payload: { chatId, text, clientMessageId, uid },
    timestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
  };

  memoryQueue.push(action);
  return action;
}

export async function getQueuedActions(ownerUid: string): Promise<QueuedAction[]> {
  requireLegacyQueueOwner(ownerUid);
  return memoryQueue.filter(item => item.payload.uid === ownerUid);
}

export async function getQueuedMessagesForChat(chatId: string, ownerUid: string): Promise<QueuedAction[]> {
  requireLegacyQueueOwner(ownerUid);
  return memoryQueue.filter(
    item => item.payload.uid === ownerUid && item.payload.chatId === chatId && item.status !== 'dead_letter'
  );
}

export async function syncQueuedActions(options: {
  ownerUid: string;
  authToken: string;
  fetchFn?: typeof fetch;
}): Promise<{ total: number; succeeded: number; failed: number }> {
  requireLegacyQueueOwner(options.ownerUid);
  if (typeof options.authToken !== 'string' || !options.authToken.trim()) {
    throw new Error('legacy_queue_auth_required');
  }
  const fetcher = options.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetcher) return { total: 0, succeeded: 0, failed: 0 };

  const actions = memoryQueue.filter(item => item.payload.uid === options.ownerUid);
  let succeeded = 0;
  let failed = 0;

  for (const action of actions) {
    if (action.status === 'dead_letter' || action.status === 'success') continue;

    const startTime = Date.now();
    try {
      const res = await fetcher('/api/messages/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.authToken}`,
        },
        body: JSON.stringify(action.payload),
      });

      const latencyMs = Date.now() - startTime;
      const receipt = (await res.json().catch(() => null)) as { success?: unknown; error?: unknown; code?: unknown } | null;

      if (res.ok && isAcknowledgedOfflineWrite(receipt)) {
        action.status = 'success';
        succeeded++;
        memoryQueue = memoryQueue.filter((a) => a.id !== action.id);

        addSyncLog({
          ownerUid: options.ownerUid,
          timestamp: new Date().toISOString(),
          action: 'SEND_MESSAGE',
          type: 'SEND_MESSAGE',
          status: 'success',
          latencyMs,
        });
      } else {
        // A 2xx without the explicit acknowledgement is an ambiguous write:
        // preserve its clientMessageId for an idempotent retry, not an early
        // success/deletion or immediate permanent failure.
        const errMsg = res.ok ? 'message_acknowledgement_missing' : responseError(res, receipt);

        failed++;
        action.retryCount = (action.retryCount || 0) + 1;
        action.lastError = errMsg;

        if ((!res.ok && !retryableStatus(res.status)) || action.retryCount >= MAX_ATTEMPTS) {
          action.status = 'dead_letter';
        } else {
          action.status = 'failed';
        }

        addSyncLog({
          ownerUid: options.ownerUid,
          timestamp: new Date().toISOString(),
          action: 'SEND_MESSAGE',
          type: 'SEND_MESSAGE',
          status: 'failed',
          latencyMs,
          details: errMsg,
        });
      }
    } catch (err: unknown) {
      const latencyMs = Date.now() - startTime;
      failed++;
      action.retryCount = (action.retryCount || 0) + 1;
      action.status = action.retryCount >= MAX_ATTEMPTS ? 'dead_letter' : 'failed';
      action.lastError = err instanceof Error ? err.message : 'network_error';

      addSyncLog({
          ownerUid: options.ownerUid,
        timestamp: new Date().toISOString(),
        action: 'SEND_MESSAGE',
        type: 'SEND_MESSAGE',
        status: 'failed',
        latencyMs,
        details: err instanceof Error ? err.message : 'network_error',
      });
    }
  }

  return { total: actions.length, succeeded, failed };
}

export async function enqueueOfflineMessage(input: {
  ownerUid: string;
  chatId: string;
  text: string;
  clientMessageId: string;
  now?: number;
}): Promise<void> {
  const payload = { chatId: input.chatId, text: input.text, clientMessageId: input.clientMessageId };
  if (!input.ownerUid || !validMessagePayload(payload)) throw new Error("invalid_offline_message");
  const db = await openDatabase();
  try {
    const id = generateQueueId(input.ownerUid, input.clientMessageId);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const existing = await request(() => store.get(id));
    if (!existing) {
      const ownedCount = await request(() => store.index("ownerUid").count(IDBKeyRange.only(input.ownerUid)));
      if (ownedCount >= MAX_ITEMS_PER_USER) {
        tx.abort();
        throw new Error("offline_queue_full");
      }
      store.put({
        id, ownerUid: input.ownerUid, url: "/api/messages/send", method: "POST", payload,
        queuedAt: input.now ?? Date.now(), attempts: 0, nextAttemptAt: 0,
      });
    }
    await transactionComplete(tx);
  } finally { db.close(); }
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function responseError(res: Response, body: { error?: unknown; code?: unknown } | null): string {
  if (typeof body?.code === 'string' && body.code) return body.code;
  if (typeof body?.error === 'string' && body.error) return body.error;
  return res.statusText || `http_${res.status}`;
}

export async function flushOfflineQueue(options: {
  ownerUid: string;
  token: string;
  fetcher?: typeof fetch;
  now?: number;
  signal?: AbortSignal;
  isCurrentUser?: () => boolean;
}): Promise<{ sent: number; failed: number; remaining: number; deadLettered: number }> {
  if (!options.ownerUid || !options.token) return { sent: 0, failed: 0, remaining: 0, deadLettered: 0 };
  // Logout/account-switch cancellation is independent of network delivery.
  // The sender must remain the active account before each attempted replay.
  const mayReplay = () => !options.signal?.aborted && (options.isCurrentUser?.() ?? true);
  if (!mayReplay()) return { sent: 0, failed: 0, remaining: 0, deadLettered: 0 };
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now();
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (error) {
    if (isIndexedDbUnavailableError(error)) return { sent: 0, failed: 0, remaining: 0, deadLettered: 0 };
    throw error;
  }
  let sent = 0;
  let failed = 0;
  try {
    const items = (await queueItemsForOwner<PendingQueueItem>(db, STORE_NAME, options.ownerUid))
      .filter(item => item.status !== 'dead_letter')
      .sort((a, b) => a.queuedAt - b.queuedAt);

    for (const item of items) {
      if (!mayReplay()) break;
      if (item.attempts >= MAX_ATTEMPTS) {
        await putItem(db, { ...item, status: 'dead_letter', deadLetteredAt: now, lastError: item.lastError ?? 'retry_limit_reached' });
        continue;
      }
      if (item.nextAttemptAt > now) continue;
      try {
        const res = await fetcher(item.url, {
          method: item.method,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.token}` },
          body: JSON.stringify(item.payload),
          signal: options.signal,
        });
        // A completed request is not permission to process another user's
        // queue after auth changed while awaiting the network response.
        if (!mayReplay()) break;
        const body = await res.json().catch(() => null) as { success?: unknown; error?: unknown; code?: unknown } | null;
        if (!mayReplay()) break;
        if (res.ok && isAcknowledgedOfflineWrite(body)) {
          await deleteItem(db, item.id);
          sent += 1;
          continue;
        }
        const error = res.ok ? 'message_acknowledgement_missing' : responseError(res, body);
        if (!res.ok && !retryableStatus(res.status)) {
          failed += 1;
          await putItem(db, { ...item, status: 'dead_letter', deadLetteredAt: now, lastError: error, nextAttemptAt: Number.MAX_SAFE_INTEGER });
          continue;
        }
        failed += 1;
        const attempts = item.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          await putItem(db, { ...item, attempts, status: 'dead_letter', deadLetteredAt: now, lastError: error, nextAttemptAt: Number.MAX_SAFE_INTEGER });
          continue;
        }
        await putItem(db, { ...item, attempts, status: 'pending', nextAttemptAt: now + retryDelayMs(attempts), lastError: error });
        break;
      } catch (err: unknown) {
        // Cancellation must not increase retry counts or dead-letter a message.
        if (!mayReplay()) break;
        failed += 1;
        const attempts = item.attempts + 1;
        const error = err instanceof Error ? err.message : 'network_error';
        if (attempts >= MAX_ATTEMPTS) {
          await putItem(db, { ...item, attempts, status: 'dead_letter', deadLetteredAt: now, lastError: error, nextAttemptAt: Number.MAX_SAFE_INTEGER });
          continue;
        }
        await putItem(db, { ...item, attempts, status: 'pending', nextAttemptAt: now + retryDelayMs(attempts), lastError: error });
        break;
      }
    }
    const current = await queueItemsForOwner<PendingQueueItem>(db, STORE_NAME, options.ownerUid);
    const remaining = current.filter(item => item.status !== 'dead_letter').length;
    // Include previously dead-lettered actions so later sync runs cannot
    // erase the user's unresolved message delivery warning.
    const deadLettered = current.filter(item => item.status === 'dead_letter').length;
    return { sent, failed, remaining, deadLettered };
  } finally { db.close(); }
}

export async function clearOfflineQueueForUser(ownerUid: string): Promise<void> {
  if (!ownerUid) return;
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (error) {
    if (isIndexedDbUnavailableError(error)) return;
    throw error;
  }
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const ownerIndex = store.index("ownerUid");
    const request = ownerIndex.openCursor(IDBKeyRange.only(ownerUid));
    request.onerror = () => {
      try { tx.abort(); } catch { /* ignore already-aborted transaction */ }
    };
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    await transactionComplete(tx);
  } finally { db.close(); }
}

function isOwnedSyncLog(value: unknown, ownerUid: string): value is SyncLogEntry {
  return typeof value === 'object' && value !== null &&
    (value as { ownerUid?: unknown }).ownerUid === ownerUid;
}

function addSyncLog(entry: SyncLogEntry): void {
  memorySyncLogs.push(entry);
  // Bound in-memory history independently of the number of accounts
  // that have used this browser session.
  if (memorySyncLogs.length > 1000) memorySyncLogs = memorySyncLogs.slice(-1000);
  try {
    const previous = getUserStorageItem('klar_sync_logs', entry.ownerUid);
    const parsed: unknown = previous ? JSON.parse(previous) : [];
    const owned = Array.isArray(parsed) ? parsed.filter(item => isOwnedSyncLog(item, entry.ownerUid)) : [];
    owned.push(entry);
    setUserStorageItem('klar_sync_logs', JSON.stringify(owned.slice(-100)), entry.ownerUid);
  } catch {
    // Diagnostics are best-effort; never block the message send path.
  }
}

export function getSyncLogs(ownerUid: string): SyncLogEntry[] {
  requireLegacyQueueOwner(ownerUid);
  try {
    const raw = getUserStorageItem('klar_sync_logs', ownerUid);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter(item => isOwnedSyncLog(item, ownerUid));
    }
  } catch { /* fallback to in-memory sync logs */ }
  return memorySyncLogs.filter(entry => entry.ownerUid === ownerUid);
}

export function clearSyncLogs(): void {
  memorySyncLogs = [];
  if (typeof klarStorage !== 'undefined') {
    try { klarStorage.removeItem('klar_sync_logs'); } catch { /* ignore storage removal errors */ }
  }
}
