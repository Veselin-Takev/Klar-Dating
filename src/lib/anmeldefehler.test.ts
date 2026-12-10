import { describe, expect, it } from 'vitest';
import { anmeldeschritt } from './anmeldefehler';

describe('anmeldeschritt', () => {
  it('redirects on auth/popup-blocked in a top-level window', () => {
    expect(anmeldeschritt('auth/popup-blocked', false)).toBe('weiterleiten');
    expect(anmeldeschritt('auth/popup-blocked')).toBe('weiterleiten');
  });

  it('reports auth/popup-blocked instead of redirecting inside an embedded iframe', () => {
    expect(anmeldeschritt('auth/popup-blocked', true)).toBe('melden');
  });

  it('cancels silently when the user closes or supersedes the popup', () => {
    expect(anmeldeschritt('auth/popup-closed-by-user', false)).toBe('abbrechen');
    expect(anmeldeschritt('auth/popup-closed-by-user', true)).toBe('abbrechen');
    expect(anmeldeschritt('auth/cancelled-popup-request', true)).toBe('abbrechen');
    expect(anmeldeschritt('auth/user-cancelled', false)).toBe('abbrechen');
  });

  it('reports unknown or empty errors to the UI', () => {
    expect(anmeldeschritt('auth/network-request-failed', false)).toBe('melden');
    expect(anmeldeschritt('auth/unauthorized-domain', true)).toBe('melden');
    expect(anmeldeschritt(undefined, false)).toBe('melden');
    expect(anmeldeschritt(null, true)).toBe('melden');
  });
});
