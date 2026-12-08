import { expect, test } from '@playwright/test';
import { completeAgeAndConsent, enterGuestPreview } from './identity-helpers';
import { expectNoWcag22AaViolations } from './helpers/axe';


test('CUJ 5: onboarding age/consent and dashboard views have no serious or critical WCAG A/AA issues', async ({ page }) => {
  await enterGuestPreview(page);
  await expect(page.getByRole('heading', { name: 'Wie alt bist du?' })).toBeVisible();
  await expectNoWcag22AaViolations(page, 'Age gate', 'form');

    await page.getByLabel('Tag', { exact: true }).fill('01');
  await page.getByLabel('Monat', { exact: true }).fill('01');
  await page.getByLabel('Jahr', { exact: true }).fill('1990');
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

  await page.getByRole('link', { name: /Chats|Gespräche/ }).first().click();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator('main#inhalt')).toBeFocused();
});
