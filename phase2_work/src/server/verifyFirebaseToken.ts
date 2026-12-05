import type { Auth, DecodedIdToken } from 'firebase-admin/auth';

function isRevocationLookupUnavailable(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    code === 'auth/insufficient-permission' ||
    code === 'app/invalid-credential' ||
    code === 'auth/internal-error' ||
    /PERMISSION_DENIED|insufficient permission|Could not load the default credentials|firebaseauth\.users\.get/i.test(
      message,
    )
  );
}

/**
 * Verifies a Firebase ID token cryptographically using the Admin SDK.
 *
 * Uses checkRevoked=false by default so verification relies solely on Google's
 * public certificates (no IAM role required, works on Starter Tier and
 * user-owned Firebase projects). When KLAR_CHECK_REVOKED_TOKENS=true is set,
 * performs revocation checks first and only falls back to cryptographic
 * verification if the Admin IAM lookup itself is unavailable.
 */
export async function verifyFirebaseIdToken(
  authInstance: Pick<Auth, 'verifyIdToken'>,
  idToken: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<DecodedIdToken> {
  if (env.KLAR_CHECK_REVOKED_TOKENS === 'true') {
    try {
      return await authInstance.verifyIdToken(idToken, true);
    } catch (error: unknown) {
      if (!isRevocationLookupUnavailable(error)) {
        throw error;
      }
    }
  }
  return authInstance.verifyIdToken(idToken, false);
}
