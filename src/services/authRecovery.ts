import {
  isSignInWithEmailLink,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailLink,
} from 'firebase/auth';
import { auth } from '../lib/firebase';

export type RecoveryCode =
  | 'emailRequired'
  | 'emailSent'
  | 'magicSent'
  | 'sendFailed'
  | 'invalidLink'
  | 'passwordUpdated';

export interface RecoveryResult {
  ok: boolean;
  code: RecoveryCode;
}

export interface MagicLinkCompletionResult {
  success: boolean;
  code?: RecoveryCode;
}

const MAGIC_EMAIL_KEY = 'klar_magic_link_email';

export async function sendPasswordReset(email: string): Promise<RecoveryResult> {
  const trimmed = email.trim();
  if (!trimmed) return { ok: false, code: 'emailRequired' };
  try {
    await sendPasswordResetEmail(auth, trimmed);
    return { ok: true, code: 'emailSent' };
  } catch {
    return { ok: false, code: 'sendFailed' };
  }
}

export async function sendMagicLink(email: string): Promise<RecoveryResult> {
  const trimmed = email.trim();
  if (!trimmed) return { ok: false, code: 'emailRequired' };
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    await sendSignInLinkToEmail(auth, trimmed, {
      url: `${origin}/`,
      handleCodeInApp: true,
    });
    if (typeof window !== 'undefined') {
      try { window.sessionStorage.setItem(MAGIC_EMAIL_KEY, trimmed); } catch { /* Storage may be blocked in restricted iframes. */ }
    }
    return { ok: true, code: 'magicSent' };
  } catch {
    return { ok: false, code: 'sendFailed' };
  }
}

export function hasMagicLink(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isSignInWithEmailLink(auth, window.location.href);
  } catch {
    return false;
  }
}

export async function completeMagicLinkSignIn(
  providedEmail?: string,
): Promise<MagicLinkCompletionResult> {
  if (typeof window === 'undefined' || !hasMagicLink()) {
    return { success: false, code: 'invalidLink' };
  }
  let storedEmail = '';
  try { storedEmail = window.sessionStorage.getItem(MAGIC_EMAIL_KEY) ?? ''; } catch { storedEmail = ''; }
  const email = (providedEmail ?? storedEmail).trim();
  if (!email) {
    return { success: false, code: 'emailRequired' };
  }
  try {
    await signInWithEmailLink(auth, email, window.location.href);
    try { window.sessionStorage.removeItem(MAGIC_EMAIL_KEY); } catch { /* ignore */ }
    return { success: true };
  } catch {
    return { success: false, code: 'invalidLink' };
  }
}
