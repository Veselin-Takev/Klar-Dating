import { afterEach, describe, expect, it } from 'vitest';
import { getGuestConsentStorage, readGuestConsent, saveGuestConsent } from './guestConsent';

describe('guestConsent storage resilience', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(window, 'sessionStorage', originalDescriptor);
    }
  });

  it('falls back to in-memory storage when window.sessionStorage throws SecurityError', () => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked in restricted iframe', 'SecurityError');
      },
    });

    const storage = getGuestConsentStorage();
    const purposes = { ki_auswertung: true, fehlerberichte: false, produktanalyse: false };

    saveGuestConsent('guest_uid_1', purposes, storage);
    expect(readGuestConsent('guest_uid_1', storage)).toEqual(purposes);
    expect(readGuestConsent('other_uid', storage)).toBeNull();
  });

  it('returns null safely when a provided storage throws on getItem', () => {
    const brokenStorage = {
      length: 0,
      clear: () => {},
      key: () => null,
      removeItem: () => {},
      setItem: () => {},
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    } as Storage;

    expect(readGuestConsent('guest_uid_2', brokenStorage)).toBeNull();
  });
});
