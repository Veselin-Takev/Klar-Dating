export function omitUndefinedFields<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, fieldValue]) => fieldValue !== undefined),
  );
}

function valueEquals(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true;

  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && expected.every((value, index) => valueEquals(actual[index], value));
  }

  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const expectedRecord = expected as Record<string, unknown>;
    const actualRecord = actual as Record<string, unknown>;
    const expectedKeys = Object.keys(expectedRecord);
    const actualKeys = Object.keys(actualRecord);
    return actualKeys.length === expectedKeys.length
      && expectedKeys.every(key =>
        Object.prototype.hasOwnProperty.call(actualRecord, key)
        && valueEquals(actualRecord[key], expectedRecord[key]),
      );
  }

  return false;
}

export function profileContainsExpectedFields(
  profile: Record<string, unknown>,
  expectedFields: Record<string, unknown>,
): boolean {
  return Object.entries(expectedFields).every(([key, expected]) =>
    Object.prototype.hasOwnProperty.call(profile, key)
    && valueEquals(profile[key], expected),
  );
}

export type ProfileWriteConfirmationCode =
  | 'ERR_PROFILE_PENDING_WRITES'
  | 'ERR_PROFILE_FIELD_MISMATCH';

export type ProfileWriteConfirmationPhase =
  | 'before_account_status_check'
  | 'after_account_status_check'
  | 'account_status_check_skipped'
  | 'not_reached';

export interface ProfileWriteFailureMetadata {
  code: string;
  hasPendingWrites: boolean | null;
  fromCache: boolean | null;
  expectedFieldGroups: Readonly<Record<string, boolean>>;
  accountStatusPhase: ProfileWriteConfirmationPhase;
}

export interface ProfileWriteConfirmationDiagnostics extends ProfileWriteFailureMetadata {
  code: ProfileWriteConfirmationCode;
  hasPendingWrites: boolean;
  fromCache: boolean;
}

export class ProfileWriteConfirmationError extends Error {
  readonly code: ProfileWriteConfirmationCode;
  readonly diagnostics: ProfileWriteConfirmationDiagnostics;

  constructor(diagnostics: ProfileWriteConfirmationDiagnostics) {
    // Preserve the existing user-facing confirmation message exactly.
    super('Die Profiländerung konnte nicht serverseitig bestätigt werden.');
    this.name = 'ProfileWriteConfirmationError';
    this.code = diagnostics.code;
    this.diagnostics = diagnostics;
  }
}

function expectedFieldGroupResults(
  profile: Record<string, unknown>,
  expectedFields: Record<string, unknown>,
): Readonly<Record<string, boolean>> {
  const groups = [
    ['interests', ['interests']],
    ['musicPreferences', ['musicPreferences']],
    ['updatedAt', ['updatedAt']],
  ] as const;
  const groupedKeys = new Set<string>();
  const results: Record<string, boolean> = {};

  for (const [group, keys] of groups) {
    const expectedGroup = Object.fromEntries(
      keys.filter(key => Object.prototype.hasOwnProperty.call(expectedFields, key))
        .map(key => [key, expectedFields[key]]),
    );
    if (Object.keys(expectedGroup).length === 0) continue;
    for (const key of Object.keys(expectedGroup)) groupedKeys.add(key);
    results[group] = profileContainsExpectedFields(profile, expectedGroup);
  }

  const otherExpectedFields = Object.fromEntries(
    Object.entries(expectedFields).filter(([key]) => !groupedKeys.has(key)),
  );
  if (Object.keys(otherExpectedFields).length > 0) {
    results.otherExpectedFields = profileContainsExpectedFields(profile, otherExpectedFields);
  }

  return results;
}

export function createProfileWriteConfirmationError(input: {
  code: ProfileWriteConfirmationCode;
  profile: Record<string, unknown>;
  expectedFields: Record<string, unknown>;
  hasPendingWrites: boolean;
  fromCache: boolean;
  accountStatusPhase: Exclude<ProfileWriteConfirmationPhase, 'not_reached'>;
}): ProfileWriteConfirmationError {
  return new ProfileWriteConfirmationError({
    code: input.code,
    hasPendingWrites: input.hasPendingWrites,
    fromCache: input.fromCache,
    expectedFieldGroups: expectedFieldGroupResults(input.profile, input.expectedFields),
    accountStatusPhase: input.accountStatusPhase,
  });
}

export function getProfileWriteFailureMetadata(error: unknown): ProfileWriteFailureMetadata {
  if (error instanceof ProfileWriteConfirmationError) return error.diagnostics;

  // Unknown SDK failures are deliberately collapsed to a static code. Raw SDK
  // messages may contain document paths or other request-specific data.
  return {
    code: 'ERR_PROFILE_WRITE_FAILED',
    hasPendingWrites: null,
    fromCache: null,
    expectedFieldGroups: {},
    accountStatusPhase: 'not_reached',
  };
}
