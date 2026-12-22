import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoWcag22AaViolations } from './helpers/axe';
import { completeAgeAndConsent, enterGuestPreview } from './identity-helpers';

async function expectVisibleKeyboardFocus(locator: Locator) {
  const visible = await locator.evaluate(element => {
    const style = window.getComputedStyle(element);
    const outlineVisible = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2;
    return element.matches(':focus-visible') && (outlineVisible || style.boxShadow !== 'none');
  });
  expect(visible, 'Keyboard focus must be visibly indicated').toBe(true);
}

async function enterAgeGate(page: Page) { await enterGuestPreview(page); await expect(page.getByRole('heading', { name: 'Wie alt bist du?' })).toBeVisible(); }
async function enterDashboard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await enterGuestPreview(page); await completeAgeAndConsent(page);
  const intro = page.getByRole('dialog', { name: 'Willkommen bei Klar' });
  await expect(intro).toBeVisible({ timeout: 15_000 });
  await intro.getByRole('button', { name: 'Einführung überspringen', exact: true }).click();
  await expect(intro).toBeHidden();
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' }); await expect(nav).toBeVisible(); return nav;
}

test.describe('WCAG 2.2 AA age gate and primary navigation', () => {
  test('three-field date announces invalid calendar dates', async ({ page }) => {
    await enterAgeGate(page);
    const day = page.getByLabel('Tag', { exact: true }), month = page.getByLabel('Monat', { exact: true }), year = page.getByLabel('Jahr', { exact: true });
    await expect(day).toBeVisible(); await expect(month).toBeVisible(); await expect(year).toBeVisible();
    await expectNoWcag22AaViolations(page, 'Age gate');
    await day.fill('31'); await month.fill('02'); await year.fill('2000');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('gültiges Geburtsdatum');
    for (const field of [day, month, year]) { await expect(field).toHaveAttribute('aria-invalid', 'true'); await expect(field).toHaveAttribute('aria-describedby', 'geburtsdatum-hinweis geburtsdatum-fehler'); }
    await expectNoWcag22AaViolations(page, 'Age gate invalid-date error');
  });
  test('underage API rejection is announced and does not advance to consent', async ({ page }) => {
    await enterAgeGate(page);
    await page.route('**/api/account/alter', async route => {
      const payload = route.request().postDataJSON() as { geburtsdatum?: string }; expect(payload.geburtsdatum).toBe('2015-01-01');
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'UNDERAGE_RESTRICTION' }) });
    });
    await page.getByLabel('Tag', { exact: true }).fill('01'); await page.getByLabel('Monat', { exact: true }).fill('01'); await page.getByLabel('Jahr', { exact: true }).fill('2015');
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('mindestens 18');
    for (const label of ['Tag','Monat','Jahr']) { const field=page.getByLabel(label,{exact:true}); await expect(field).toHaveAttribute('aria-invalid','true'); await expect(field).toHaveAttribute('aria-describedby','geburtsdatum-hinweis geburtsdatum-fehler'); }
    await expect(page.getByRole('heading', { name: 'Wie alt bist du?' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Womit bist du einverstanden?' })).toHaveCount(0);
    await expectNoWcag22AaViolations(page, 'Age gate underage error');
  });
  test('age gate keyboard order, visible focus and exit without keyboard trap', async ({ page }) => {
    await enterAgeGate(page);
    const language=page.locator('.klar-language-switcher select'), day=page.getByLabel('Tag',{exact:true}), month=page.getByLabel('Monat',{exact:true}), year=page.getByLabel('Jahr',{exact:true}), submit=page.getByRole('button',{name:'Weiter',exact:true});
    await day.fill('01'); await month.fill('01'); await year.fill('1990');
    await expect(submit).toBeEnabled();
    await language.focus();
    await expectVisibleKeyboardFocus(language);
    for (const control of [day, month, year, submit]) {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
      await expectVisibleKeyboardFocus(control);
    }
    await page.keyboard.press('Tab');
    expect(await page.locator('form').evaluate(form=>form.contains(document.activeElement)),'Tab must leave age gate form').toBe(false);
    await submit.focus();
    for (const control of [year, month, day, language]) {
      await page.keyboard.press('Shift+Tab');
      await expect(control).toBeFocused();
      await expectVisibleKeyboardFocus(control);
    }
  });
  for (const viewport of [{name:'desktop',width:1280},{name:'mobile',width:320}]) {
    test('six primary navigation links are keyboard accessible on '+viewport.name, async ({page}) => {
      const nav=await enterDashboard(page,viewport.width); await expect(nav.getByRole('link')).toHaveCount(6);
      const hrefs=await nav.getByRole('link').evaluateAll(links=>links.map(link=>link.getAttribute('href')));
      expect(hrefs).toEqual(['/','/chats','/ai-coach','/rituals','/tips','/profile']);
      await expectNoWcag22AaViolations(page,'Primary navigation '+viewport.name);
      const links=nav.getByRole('link'); await links.first().focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
      await expect(links.first()).toBeFocused(); await expectVisibleKeyboardFocus(links.first());
      for(let i=1;i<6;i+=1){await page.keyboard.press('Tab');await expect(links.nth(i)).toBeFocused();await expectVisibleKeyboardFocus(links.nth(i));}
      await page.keyboard.press('Tab'); expect(await nav.evaluate(el=>el.contains(document.activeElement)),'Tab must leave navigation').toBe(false);
      await links.first().focus(); await page.keyboard.press('Shift+Tab'); expect(await nav.evaluate(el=>el.contains(document.activeElement)),'Shift+Tab must leave navigation').toBe(false);
    });
  }
});
