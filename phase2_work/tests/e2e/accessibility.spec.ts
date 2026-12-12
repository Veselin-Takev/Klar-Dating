import { expect, test, type Page } from '@playwright/test';
import { completeAgeAndConsent, enterGuestPreview } from './identity-helpers';
import { expectNoWcag22AaViolations } from './helpers/axe';

async function enterDashboard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await enterGuestPreview(page);
  await completeAgeAndConsent(page);
  const introduction = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(introduction).toBeVisible({ timeout: 15_000 });
  await introduction.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await expect(introduction).toBeHidden();
}

async function expectNoHorizontalPageScroll(page: Page, context: string) {
  const metrics = await page.evaluate(() => {
    const root = document.getElementById('root');
    const main = document.querySelector('main');
    const viewport = document.documentElement.clientWidth;
    const elements = [
      { name: 'documentElement', width: document.documentElement.scrollWidth },
      { name: 'body', width: document.body.scrollWidth },
      { name: '#root', width: root?.scrollWidth ?? 0 },
      { name: 'main', width: main?.scrollWidth ?? 0 },
    ];
    return { viewport, offenders: elements.filter(element => element.width > viewport + 1) };
  });
  expect(metrics.offenders, `${context}: horizontal overflow at ${metrics.viewport}px CSS viewport`).toEqual([]);
}

test.describe('WCAG 2.2 AA release gate', () => {
  test('public entry has no detectable WCAG A/AA violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Willkommen bei Klar' })).toBeVisible();
    await expectNoWcag22AaViolations(page, 'Public entry');
  });

  test('public entry exposes a visible keyboard focus indicator', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Willkommen bei Klar' })).toBeVisible();
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    await expect(focused).toBeVisible();
    const focusStyle = await focused.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        isFocusVisible: element.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
      };
    });
    expect(focusStyle.isFocusVisible).toBe(true);
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).toBeGreaterThanOrEqual(2);
  });

  test('age gate reflows at 320 CSS px without horizontal scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await enterGuestPreview(page);
    await expect(page.getByRole('heading', { name: 'Wie alt bist du?' })).toBeVisible();
    await expect(page.getByLabel('Tag', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Monat', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Jahr', { exact: true })).toBeVisible();
    await expectNoHorizontalPageScroll(page, 'Age gate');
    await expectNoWcag22AaViolations(page, 'Age gate at 320 CSS px');
  });

  test('all six mobile primary-navigation targets meet the Klar 44x44px touch baseline at 320 CSS px', async ({ page }) => {
    await enterDashboard(page, 320);
    const navigation = page.getByRole('navigation', { name: 'Hauptnavigation' });
    await expect(navigation).toBeVisible();
    const links = navigation.getByRole('link');
    await expect(links).toHaveCount(6);
    const targets = await links.evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return {
        label: element.getAttribute('aria-label') || element.textContent?.trim() || '(unnamed)',
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      };
    }));
    for (const target of targets) {
      expect(
        target.width >= 44 && target.height >= 44,
        `Touch target "${target.label}" is ${target.width}x${target.height}px; Klar requires at least 44x44px.`,
      ).toBe(true);
    }
    await expectNoHorizontalPageScroll(page, 'Mobile primary navigation');
    await expectNoWcag22AaViolations(page, 'Mobile primary navigation at 320 CSS px');
  });

  test('SPA navigation by keyboard transfers focus to the main content landmark', async ({ page }) => {
    await enterDashboard(page, 1280);
    const chatsLink = page.getByRole('link', { name: /Chats|Gespräche/ }).first();
    await chatsLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/chats$/);
    await expect(page.locator('main#inhalt')).toBeFocused();
  });
});
