import { afterEach, describe, expect, it } from 'vitest';
import {
  clearOfflineQueueForUser,
  flushDatePrepChecklist,
  flushOfflineQueue,
  loadQueuedDatePrepChecklist,
} from './offlineQueue';

const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

function restoreIndexedDb() {
  if (originalIndexedDbDescriptor) {
    Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
  } else {
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  }
}

describe('offlineQueue restricted-iframe resilience', () => {
  afterEach(() => {
    restoreIndexedDb();
  });

  it('returns empty sync results when indexedDB is undefined', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    await expect(
      flushOfflineQueue({ ownerUid: 'guest-1', token: 'token-1' })
    ).resolves.toEqual({ sent: 0, failed: 0, remaining: 0, deadLettered: 0 });
    await expect(
      flushDatePrepChecklist({ ownerUid: 'guest-1', token: 'token-1' })
    ).resolves.toEqual({ synced: false, remaining: false });
    await expect(loadQueuedDatePrepChecklist('guest-1')).resolves.toBeNull();
    await expect(clearOfflineQueueForUser('guest-1')).resolves.toBeUndefined();
  });

  it('degrades gracefully when indexedDB getter or open() throws SecurityError', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        throw new DOMException('Blocked by sandbox', 'SecurityError');
      },
    });

    await expect(
      flushOfflineQueue({ ownerUid: 'guest-1', token: 'token-1' })
    ).resolves.toEqual({ sent: 0, failed: 0, remaining: 0, deadLettered: 0 });

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          throw new DOMException('Blocked by sandbox', 'SecurityError');
        },
      },
    });

    await expect(
      flushOfflineQueue({ ownerUid: 'guest-1', token: 'token-1' })
    ).resolves.toEqual({ sent: 0, failed: 0, remaining: 0, deadLettered: 0 });
    await expect(
      flushDatePrepChecklist({ ownerUid: 'guest-1', token: 'token-1' })
    ).resolves.toEqual({ synced: false, remaining: false });
    await expect(clearOfflineQueueForUser('guest-1')).resolves.toBeUndefined();
  });

  it('rethrows unexpected open errors instead of masking them', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          throw new Error('corrupted_store');
        },
      },
    });

    await expect(
      flushOfflineQueue({ ownerUid: 'guest-1', token: 'token-1' })
    ).rejects.toThrow('corrupted_store');
  });
});
