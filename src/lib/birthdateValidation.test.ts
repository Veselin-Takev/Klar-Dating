import { describe, expect, it } from 'vitest';
import { validateBirthdateFields } from './birthdateValidation';

describe('validateBirthdateFields', () => {
  const REF_DATE = new Date(Date.UTC(2026, 11, 8)); // 2026-12-08

  it('accepts a valid adult birthdate and returns canonical zero-padded ISO YYYY-MM-DD', () => {
    expect(
      validateBirthdateFields({ day: '15', month: '04', year: '1992' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '1992-04-15',
      day: 15,
      month: 4,
      year: 1992,
    });
  });

  it('trims whitespace and zero-pads single-digit day and month values', () => {
    expect(
      validateBirthdateFields({ day: ' 5 ', month: ' 4 ', year: ' 1992 ' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '1992-04-05',
      day: 5,
      month: 4,
      year: 1992,
    });
  });

  it('rejects completely empty fields and focuses day first', () => {
    expect(
      validateBirthdateFields({ day: '', month: '   ', year: '' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'MISSING_ALL',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    });
  });

  it('reports field-specific errors and targets the first invalid field in DOM order', () => {
    expect(
      validateBirthdateFields({ day: 'ab', month: '04', year: '1992' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'INVALID_DAY',
      invalidFields: ['day'],
      firstInvalidField: 'day',
    });

    expect(
      validateBirthdateFields({ day: '15', month: '13', year: '1992' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'INVALID_MONTH',
      invalidFields: ['month'],
      firstInvalidField: 'month',
    });

    expect(
      validateBirthdateFields({ day: '15', month: '04', year: '92' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'INVALID_YEAR',
      invalidFields: ['year'],
      firstInvalidField: 'year',
    });

    expect(
      validateBirthdateFields({ day: '15', month: '00', year: '1899' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'INVALID_MONTH',
      invalidFields: ['month', 'year'],
      firstInvalidField: 'month',
    });
  });

  it('rejects impossible calendar dates such as 31.02.1995, 31.04.1990, and non-leap 29.02 dates', () => {
    for (const invalid of [
      { day: '31', month: '02', year: '1995' },
      { day: '31', month: '04', year: '1990' },
      { day: '29', month: '02', year: '2001' },
      { day: '29', month: '02', year: '1900' },
    ]) {
      expect(validateBirthdateFields(invalid, REF_DATE)).toEqual({
        ok: false,
        code: 'INVALID_CALENDAR_DATE',
        invalidFields: ['day', 'month', 'year'],
        firstInvalidField: 'day',
      });
    }
  });

  it('accepts valid leap-day birthdates (29.02.2000 and 29.02.2004)', () => {
    expect(
      validateBirthdateFields({ day: '29', month: '02', year: '2000' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '2000-02-29',
      day: 29,
      month: 2,
      year: 2000,
    });
    expect(
      validateBirthdateFields({ day: '29', month: '02', year: '2004' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '2004-02-29',
      day: 29,
      month: 2,
      year: 2004,
    });
  });

  it('rejects future dates deterministically', () => {
    expect(
      validateBirthdateFields({ day: '15', month: '04', year: '2027' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'FUTURE_DATE',
      invalidFields: ['year'],
      firstInvalidField: 'year',
    });

    expect(
      validateBirthdateFields({ day: '09', month: '12', year: '2026' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'FUTURE_DATE',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    });
  });

  it('enforces the exact 18th-birthday boundary and rejects minors', () => {
    // Exactly 18 years old on 2026-12-08
    expect(
      validateBirthdateFields({ day: '08', month: '12', year: '2008' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '2008-12-08',
      day: 8,
      month: 12,
      year: 2008,
    });

    // 1 day too young (turns 18 tomorrow)
    expect(
      validateBirthdateFields({ day: '09', month: '12', year: '2008' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'UNDERAGE',
      invalidFields: ['day', 'month', 'year'],
      firstInvalidField: 'day',
    });
  });

  it('enforces the 120-year plausibility upper bound', () => {
    expect(
      validateBirthdateFields({ day: '08', month: '12', year: '1906' }, REF_DATE),
    ).toEqual({
      ok: true,
      isoDate: '1906-12-08',
      day: 8,
      month: 12,
      year: 1906,
    });

    expect(
      validateBirthdateFields({ day: '08', month: '12', year: '1905' }, REF_DATE),
    ).toEqual({
      ok: false,
      code: 'IMPLAUSIBLE_AGE',
      invalidFields: ['year'],
      firstInvalidField: 'year',
    });
  });
});
