import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { axe } from 'jest-axe';
import '../i18n/config';
import Login from './Login';

const authMocks = vi.hoisted(() => ({
  signInWithGoogle: vi.fn(),
  signInAsGuest: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
}));

vi.mock('../lib/AuthContext', () => ({
  useAuth: () => authMocks,
}));

function renderLogin() {
  return render(
    <MemoryRouter>
      <Login />
    </MemoryRouter>,
  );
}

describe('Login screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.signInWithGoogle.mockResolvedValue(undefined);
    authMocks.signInAsGuest.mockResolvedValue(undefined);
    authMocks.signInWithEmail.mockResolvedValue(undefined);
    authMocks.signUpWithEmail.mockResolvedValue(undefined);
  });

  it('has no accessibility violations', async () => {
    const { container } = renderLogin();
    const results = await axe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('shows accessible error alert and focuses email when submitted empty', () => {
    renderLogin();
    const emailInput = screen.getByLabelText(/E-Mail Adresse|Email address/i);
    const submitButton = screen.getByRole('button', { name: /^(Anmelden|Sign in)$/i });

    fireEvent.click(submitButton);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/fülle alle Felder aus|complete all fields/i);
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(emailInput);
    expect(authMocks.signInWithEmail).not.toHaveBeenCalled();
  });

  it('rejects malformed email addresses and focuses email input', () => {
    renderLogin();
    const emailInput = screen.getByLabelText(/E-Mail Adresse|Email address/i);
    const passwordInput = screen.getByLabelText(/Passwort|Password/i);
    const submitButton = screen.getByRole('button', { name: /^(Anmelden|Sign in)$/i });

    fireEvent.change(emailInput, { target: { value: 'invalid-email' } });
    fireEvent.change(passwordInput, { target: { value: 'secret123' } });
    fireEvent.click(submitButton);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/gültige E-Mail-Adresse|valid email address/i);
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(emailInput);
    expect(authMocks.signInWithEmail).not.toHaveBeenCalled();
  });

  it('focuses password input when email is valid and password is empty', () => {
    renderLogin();
    const emailInput = screen.getByLabelText(/E-Mail Adresse|Email address/i);
    const passwordInput = screen.getByLabelText(/Passwort|Password/i);
    const submitButton = screen.getByRole('button', { name: /^(Anmelden|Sign in)$/i });

    fireEvent.change(emailInput, { target: { value: 'alex@example.com' } });
    fireEvent.click(submitButton);

    expect(passwordInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(passwordInput);
    expect(authMocks.signInWithEmail).not.toHaveBeenCalled();
  });

  it('surfaces actionable message when Google popup is blocked in an embedded preview', async () => {
    authMocks.signInWithGoogle.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /Mit Google anmelden|Sign in with Google/i }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toMatch(/Pop-ups|pop-ups/i);
    });
  });

  it('triggers guest sign-in and surfaces network errors cleanly', async () => {
    authMocks.signInAsGuest.mockRejectedValueOnce({ code: 'auth/network-request-failed' });
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /Als Gast fortfahren|Continue as guest/i }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toMatch(/Netzwerkfehler|Network error/i);
    });
    expect(authMocks.signInAsGuest).toHaveBeenCalledTimes(1);
  });
});
