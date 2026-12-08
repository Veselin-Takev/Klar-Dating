import { expect, test } from '@playwright/test';
import { completeAgeAndConsent, enterGuestPreview } from './identity-helpers';
import { expectNoWcag22AaViolations } from './helpers/axe';


test('CUJ 5: onboarding age/consent and dashboard views have no serious or critical WCAG A/AA issues', async ({ page }) => {
  await enterGuestPreview(page);
  await expect(page.getByRole('heading', { name: 'Wie alt bist du?' })).toBeVisible();
  const day = page.getByLabel('Tag', { exact: true });
  const month = page.getByLabel('Monat', { exact: true });
  const year = page.getByLabel('Jahr', { exact: true });
  const birthdateHelp = page.locator('#geburtsdatum-hinweis');
  await expect(day).toBeVisible();
  await expect(month).toBeVisible();
  await expect(year).toBeVisible();
  await expect(birthdateHelp).toBeVisible();
  for (const field of [day, month, year]) {
    await expect(field).toHaveAttribute('aria-invalid', 'false');
    await expect(field).toHaveAttribute('aria-describedby', 'geburtsdatum-hinweis');
  }
  await expectNoWcag22AaViolations(page, 'Age gate initial state');
  await expectNoWcag22AaViolations(page, 'Age gate');

  // A non-existent calendar date must be announced and linked to all fields.
  await day.fill('31');
  await month.fill('02');
  await year.fill('2000');
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('gültiges Geburtsdatum');
  for (const field of [day, month, year]) {
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAttribute('aria-describedby', 'geburtsdatum-hinweis geburtsdatum-fehler');
  }
  await expectNoWcag22AaViolations(page, 'Age gate invalid calendar date');

  await day.fill('01');
  await month.fill('01');
  await year.fill('1990');
  const ageResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/account/alter'
    && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  expect((await ageResponse).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Womit bist du einverstanden?' })).toBeVisible();
  await expectNoWcag22AaViolations(page, 'Consent gate');

  await page.getByRole('button', { name: 'Nichts davon', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible({ timeout: 15000 });
  const introduction = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(introduction).toBeVisible({ timeout: 15_000 });
  await introduction.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await expect(introduction).toBeHidden();
  await expectNoWcag22AaViolations(page, 'Dashboard');
});

test('CUJ 5: Profile safety and account controls have no serious or critical WCAG A/AA issues', async ({ page }) => {
  await enterGuestPreview(page);
  await completeAgeAndConsent(page);
  await page.goto('/profile');
  const introduction = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(introduction).toBeVisible();
  await introduction.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await page.getByRole('tab', { name: 'Einstellungen', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Datenschutz und Einwilligungen' })).toBeVisible();
  await expectNoWcag22AaViolations(page, 'Profile safety / consent settings');

  await page.getByRole('button', { name: 'Erweitert & Konto' }).click();
  await expect(page.getByRole('button', { name: 'Konto löschen' })).toBeVisible();
  await expectNoWcag22AaViolations(page, 'Profile safety / account controls');
});

test('Dashboard onboarding dialog receives focus, contains keyboard focus, and closes with Escape', async ({ page }) => {
  await enterGuestPreview(page);
  await completeAgeAndConsent(page);
  const dialog = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await expectNoWcag22AaViolations(page, 'Dashboard onboarding dialog');

  const first = dialog.getByRole('button').first();
  const last = dialog.getByRole('button').last();
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const focusRemainsInDialog = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
  expect(focusRemainsInDialog, 'Focus must leave the dialog when it closes').toBe(false);
});

test('SPA navigation moves keyboard focus to the main content landmark', async ({ page }) => {
  await enterGuestPreview(page);
  await completeAgeAndConsent(page);

  // Consent completion exposes the dashboard, but first-run onboarding can
  // still present its own modal overlay. Dismiss it through its accessible
  // control before exercising pointer-driven SPA navigation.
  const introduction = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(introduction).toBeVisible();
  await introduction.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await expect(introduction).toBeHidden();

  const chatsLink = page.getByRole('link', { name: /Chats|Gespräche/ }).first();
  await chatsLink.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator('main#inhalt')).toBeFocused();
});
