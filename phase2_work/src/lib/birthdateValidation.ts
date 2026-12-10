export type BirthdateField = 'day' | 'month' | 'year';

export type BirthdateErrorCode =
  | 'MISSING_ALL'
  | 'INVALID_DAY'
  | 'INVALID_MONTH'
  | 'INVALID_YEAR'
  | 'INVALID_CALENDAR_DATE'
  | 'FUTURE_DATE'
  | 'UNDERAGE'
  | 'IMPLAUSIBLE_AGE';

export interface BirthdateFieldsInput {
  day: string;
  month: string;
  year: string;
}

export type BirthdateValidationResult =
  | {
      ok: true;
      isoDate: string;
      day: number;
      month: number;
      year: number;
    }
  | {
      ok: false;
      code: BirthdateErrorCode;
      invalidFields: BirthdateField[];
      firstInvalidField: BirthdateField;
    };

const MIN_BIRTH_YEAR = 1900;
const MIN_ADULT_AGE = 18;
const MAX_PLAUSIBLE_AGE = 120;

/**
 * Pure client-side birthdate validation for the 3-field WCAG 2.2 AA age gate.
 * Mirrors the server-side Gregorian calendar & minimum-age rules in src/server/pure.ts
 * without replacing or weakening server-side enforcement.
 */
export function validateBirthdateFields(
  input: BirthdateFieldsInput,
  referenceDate: Date = new Date(),
): BirthdateValidationResult {
  const rawDay = input.day.trim();
  const rawMonth = input.month.trim();
  const rawYear = input.year.trim();

  if (!rawDay && !rawMonth && !rawYear) {
    return {
      ok: false,
      code: 'MISSING_ALL',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    };
  }

  const invalidFields: BirthdateField[] = [];

  const dayDigitsOk = /^\d{1,2}$/.test(rawDay);
  const day = dayDigitsOk ? Number(rawDay) : NaN;
  if (!dayDigitsOk || !Number.isInteger(day) || day < 1 || day > 31) {
    invalidFields.push('day');
  }

  const monthDigitsOk = /^\d{1,2}$/.test(rawMonth);
  const month = monthDigitsOk ? Number(rawMonth) : NaN;
  if (!monthDigitsOk || !Number.isInteger(month) || month < 1 || month > 12) {
    invalidFields.push('month');
  }

  const yearDigitsOk = /^\d{4}$/.test(rawYear);
  const year = yearDigitsOk ? Number(rawYear) : NaN;
  if (!yearDigitsOk || !Number.isInteger(year) || year < MIN_BIRTH_YEAR) {
    invalidFields.push('year');
  }

  if (invalidFields.length > 0) {
    const firstInvalidField = invalidFields[0];
    const code: BirthdateErrorCode =
      firstInvalidField === 'day'
        ? 'INVALID_DAY'
        : firstInvalidField === 'month'
          ? 'INVALID_MONTH'
          : 'INVALID_YEAR';
    return {
      ok: false,
      code,
      invalidFields,
      firstInvalidField,
    };
  }

  // Real Gregorian calendar date check via UTC roundtrip (rejects 31.02.1995, 29.02.2023, etc.)
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    return {
      ok: false,
      code: 'INVALID_CALENDAR_DATE',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    };
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth();
  const refDay = referenceDate.getUTCDate();
  const todayUtc = new Date(Date.UTC(refYear, refMonth, refDay));

  if (dob.getTime() > todayUtc.getTime()) {
    const futureFields: BirthdateField[] = year > refYear ? ['year'] : ['day', 'month', 'year'];
    return {
      ok: false,
      code: 'FUTURE_DATE',
      invalidFields: futureFields,
      firstInvalidField: futureFields[0],
    };
  }

  let age = refYear - year;
  const monthDiff = refMonth - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && refDay < day)) {
    age -= 1;
  }

  if (age < MIN_ADULT_AGE) {
    return {
      ok: false,
      code: 'UNDERAGE',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    };
  }

  if (age > MAX_PLAUSIBLE_AGE) {
    return {
      ok: false,
      code: 'IMPLAUSIBLE_AGE',
      invalidFields: ['year'],
      firstInvalidField: 'year',
    };
  }

  const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    ok: true,
    isoDate,
    day,
    month,
    year,
  };
}
