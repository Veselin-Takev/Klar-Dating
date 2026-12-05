export function isValidSentryDsn(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.username) &&
      Boolean(parsed.hostname) &&
      /\/\d+$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function resolveSentryDsn(raw: unknown, isProd: boolean): string | null {
  if (!isProd) return null;
  return isValidSentryDsn(raw) ? raw.trim() : null;
}
