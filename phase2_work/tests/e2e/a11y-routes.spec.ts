import { expect, test, type Page } from '@playwright/test';
import { completeAgeAndConsent, enterGuestPreview } from './identity-helpers';
import { expectNoWcag22AaViolations } from './helpers/axe';

const ROUTE_CASES = [
  { name: 'Dashboard', path: '/' },
  { name: 'Chats', path: '/chats' },
  { name: 'Chat detail', path: '/chat/a11y-regression' },
  { name: 'AI Coach', path: '/ai-coach' },
  { name: 'Tips', path: '/tips' },
  { name: 'Profile', path: '/profile' },
  { name: 'Klar Plus', path: '/klar-plus' },
  { name: 'Milestones', path: '/meilensteine' },
  { name: 'Rituals', path: '/rituals' },
  { name: 'Safety Center', path: '/safety' },
  { name: 'Verification', path: '/verifizierung' },
  { name: 'Admin dashboard', path: '/admin' },
  { name: 'Legal text detail', path: '/rechtstexte/datenschutz' },
  { name: 'Legal text index', path: '/rechtstexte' },
  { name: 'Contract action', path: '/vertraege/kuendigen' },
  { name: 'Contract index', path: '/vertraege' },
] as const;

async function enterAuthenticatedGuest(page: Page) {
  await page.setViewportSize({ width: 320, height: 900 });
  await enterGuestPreview(page);
  await completeAgeAndConsent(page);
  const introduction = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(introduction).toBeVisible({ timeout: 15_000 });
  await introduction.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await expect(introduction).toBeHidden();
}

async function expectReflow(page: Page, routeName: string) {
  const metrics = await page.evaluate(() => {
    const root = document.getElementById('root');
    const main = document.querySelector('main');
    const viewport = document.documentElement.clientWidth;
    const widths = [
      { element: 'documentElement', scrollWidth: document.documentElement.scrollWidth },
      { element: 'body', scrollWidth: document.body.scrollWidth },
      { element: '#root', scrollWidth: root?.scrollWidth ?? 0 },
      { element: 'main', scrollWidth: main?.scrollWidth ?? 0 },
    ];
    return { viewport, offenders: widths.filter(item => item.scrollWidth > viewport + 1) };
  });
  expect(metrics.offenders, `${routeName}: horizontal overflow at ${metrics.viewport}px CSS viewport`).toEqual([]);
}

test.describe('WCAG 2.2 AA route coverage — 320 CSS px reflow and full-page Axe', () => {
  for (const route of ROUTE_CASES) {
    test(`${route.name} (${route.path}) reflows and has no WCAG A/AA violations`, async ({ page }) => {
      await enterAuthenticatedGuest(page);
      await page.goto(route.path);
      await expect.poll(() => page.locator('body').evaluate(element => (element.textContent?.trim().length ?? 0) > 0)).toBe(true);
      if (route.path === '/vertraege/kuendigen') {
        await expect(page.locator('html')).toHaveAttribute('lang', 'de');
        await expect(page).toHaveTitle(/Klar/);
      }
      if (route.path === '/ai-coach') {
        const coachInput = page.locator('#coach-nachricht');
        await expect(coachInput).toBeVisible({ timeout: 15_000 });
        const rowMetrics = await page.evaluate(() => {
          const input = document.getElementById('coach-nachricht');
          const row = input?.parentElement;
          const send = document.querySelector('button[aria-label="Nachricht senden"]');
          const sendRect = send?.getBoundingClientRect();
          return {
            hasRow: Boolean(row),
            rowScrollW: row?.scrollWidth ?? 0,
            rowClientW: row?.clientWidth ?? 0,
            hasSend: Boolean(send),
            sendWidth: sendRect?.width ?? 0,
            sendScrollW: send?.scrollWidth ?? 0,
            sendClientW: send?.clientWidth ?? 0,
          };
        });
        expect(rowMetrics.hasRow, 'AI Coach input row must exist').toBe(true);
        expect(rowMetrics.rowScrollW, 'AI Coach input row must not overflow at 320px').toBeLessThanOrEqual(rowMetrics.rowClientW + 1);
        expect(rowMetrics.hasSend, 'AI Coach send button must exist').toBe(true);
        expect(rowMetrics.sendWidth, 'AI Coach send button must not be crushed below 48px').toBeGreaterThanOrEqual(48);
        expect(rowMetrics.sendScrollW, 'AI Coach send button icon must not overflow button').toBeLessThanOrEqual(rowMetrics.sendClientW + 1);
      }
      await expectReflow(page, route.name);
      await expectNoWcag22AaViolations(page, `${route.name} route ${route.path}`);
    });
  }

  test('unknown route follows the documented not-found redirect without accessibility regressions', async ({ page }) => {
    await enterAuthenticatedGuest(page);
    await page.goto('/a11y-unmatched-route');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Entdecken' })).toBeVisible();
    await expectReflow(page, 'Wildcard fallback');
    await expectNoWcag22AaViolations(page, 'Wildcard fallback route');
  });
});
