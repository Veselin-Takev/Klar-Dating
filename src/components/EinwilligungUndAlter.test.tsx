import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { axe } from 'jest-axe';
import { EinwilligungUndAlter } from './EinwilligungUndAlter';
import i18n from '../i18n/config';

const refreshProfileMock = vi.fn();

vi.mock('../lib/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'user-123', isAnonymous: false },
    refreshProfile: refreshProfileMock,
  }),
}));

vi.mock('../lib/api', () => ({
  getAuthToken: vi.fn().mockResolvedValue('test-token'),
}));

function renderAgeGate() {
  return render(
    <MemoryRouter>
      <EinwilligungUndAlter />
    </MemoryRouter>,
  );
}

describe('EinwilligungUndAlter (WCAG 2.2 AA age gate)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('de');
    refreshProfileMock.mockReset();
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('renders a fieldset with legend, helper text, 3 labeled numeric fields, active Weiter button, and accessible language selector', async () => {
    const { container } = renderAgeGate();

    const group = screen.getByRole('group', { name: 'Geburtsdatum' });
    expect(group.tagName).toBe('FIELDSET');

    expect(screen.getByText('Mindestalter: 18 Jahre. Beispiel: 15.04.1992')).toBeInTheDocument();

    const dayInput = screen.getByLabelText('Tag');
    const monthInput = screen.getByLabelText('Monat');
    const yearInput = screen.getByLabelText('Jahr');

    expect(dayInput).toHaveAttribute('type', 'text');
    expect(dayInput).toHaveAttribute('inputmode', 'numeric');
    expect(dayInput).toHaveAttribute('autocomplete', 'bday-day');

    expect(monthInput).toHaveAttribute('type', 'text');
    expect(monthInput).toHaveAttribute('inputmode', 'numeric');
    expect(monthInput).toHaveAttribute('autocomplete', 'bday-month');

    expect(yearInput).toHaveAttribute('type', 'text');
    expect(yearInput).toHaveAttribute('inputmode', 'numeric');
    expect(yearInput).toHaveAttribute('autocomplete', 'bday-year');

    const submitButton = screen.getByRole('button', { name: 'Weiter' });
    expect(submitButton).toBeEnabled();
    expect(submitButton).not.toHaveAttribute('disabled');

    const languageSelect = screen.getByRole('combobox', { name: 'Sprache wählen' });
    expect(languageSelect).toHaveAttribute('aria-label', 'Sprache wählen');

    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('does not auto-submit while typing and validates only on submit click', () => {
    renderAgeGate();

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '04' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: '1992' } });

    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('shows accessible error alert and focuses first field on empty submit', async () => {
    const { container } = renderAgeGate();

    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Bitte gib dein Geburtsdatum an.');
    expect(alert).toHaveAttribute('id', 'geb-fehler');

    const dayInput = screen.getByLabelText('Tag');
    const monthInput = screen.getByLabelText('Monat');
    const yearInput = screen.getByLabelText('Jahr');

    expect(dayInput).toHaveAttribute('aria-invalid', 'true');
    expect(monthInput).toHaveAttribute('aria-invalid', 'true');
    expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    expect(dayInput.getAttribute('aria-describedby')).toContain('geb-hinweis');
    expect(dayInput.getAttribute('aria-describedby')).toContain('geb-fehler');
    expect(dayInput).toHaveFocus();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('rejects impossible calendar date 31.02.1995 with role=alert and focuses day input', () => {
    renderAgeGate();

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '31' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '02' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: '1995' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Kalenderdatum existiert nicht/i);
    expect(screen.getByLabelText('Tag')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Tag')).toHaveFocus();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('focuses specifically the first invalid field when only year is invalid', () => {
    renderAgeGate();

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '04' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: '92' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    expect(screen.getByLabelText('Tag')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByLabelText('Monat')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByLabelText('Jahr')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Jahr')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/vierstelliges Geburtsjahr/i);
  });

  it('rejects underage users client-side before contacting server', () => {
    renderAgeGate();
    const underageYear = String(new Date().getUTCFullYear() - 15);

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '04' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: underageYear } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    expect(screen.getByRole('alert')).toHaveTextContent(/mindestens 18 Jahre/i);
    expect(screen.getByLabelText('Tag')).toHaveFocus();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('shows a dedicated over-120-years message for 20.10.1901 instead of the >= 1900 error', () => {
    renderAgeGate();

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: '1901' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/über 120 Jahren/i);
    expect(alert).not.toHaveTextContent(/ab 1900/i);
    expect(screen.getByLabelText('Jahr')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Jahr')).toHaveFocus();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('preserves fail-closed server verification and profile readback before advancing to consent', async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, isAdult: true, geburtsdatum: '1992-04-15' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    // First attempt: refreshProfile does NOT confirm isAdult/geburtsdatum -> must stay fail-closed!
    refreshProfileMock.mockResolvedValueOnce({ isAdult: false, geburtsdatum: null });

    renderAgeGate();

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Monat'), { target: { value: '04' } });
    fireEvent.change(screen.getByLabelText('Jahr'), { target: { value: '1992' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Die Angabe konnte nicht geprüft werden.'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/alter',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ geburtsdatum: '1992-04-15' }),
      }),
    );
    expect(screen.getByRole('heading', { name: 'Wie alt bist du?' })).toBeInTheDocument();

    // Second attempt: server AND refreshProfile confirm -> advances to consent step
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, isAdult: true, geburtsdatum: '1992-04-15' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    refreshProfileMock.mockResolvedValueOnce({ isAdult: true, geburtsdatum: '1992-04-15' });

    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Womit bist du einverstanden?' })).toBeInTheDocument(),
    );
  });
});
