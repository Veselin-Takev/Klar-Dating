import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

const IMPACT_ORDER: Record<string, number> = {
  critical: 0,
  serious: 1,
  moderate: 2,
  minor: 3,
};
const UNKNOWN_IMPACT_ORDER = 4;

async function waitForStableThemeTransitions(page: Page) {
  await expect.poll(
    () => page.locator('html').evaluate(root =>
      root.classList.contains('light') || root.classList.contains('dark'),
    ),
    { message: 'ThemeProvider must apply a theme before the WCAG scan' },
  ).toBe(true);

  await page.evaluate(async () => {
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await nextFrame();
      const runningTransitions = document.getAnimations().filter(
        animation => animation.constructor.name === 'CSSTransition' && animation.playState === 'running',
      );

      if (runningTransitions.length > 0) {
        await Promise.all(runningTransitions.map(animation => animation.finished.catch(() => undefined)));
        continue;
      }

      await nextFrame();
      const transitionsRemain = document.getAnimations().some(
        animation => animation.constructor.name === 'CSSTransition' && animation.playState === 'running',
      );
      if (!transitionsRemain) return;
    }

    throw new Error('CSS transitions did not settle before the WCAG scan.');
  });
}

export async function expectNoWcag22AaViolations(page: Page, context: string) {
  await waitForStableThemeTransitions(page);
  // Always audit the complete rendered document. No selector/landmark
  // restriction: adjacent controls and live regions are part of the same UI.
  const results = await new AxeBuilder({ page })
    .withTags([...WCAG_22_AA_TAGS])
    .analyze();

  const findings = results.violations.flatMap(violation =>
    violation.nodes.map(node => ({
      ruleId: violation.id,
      impact: violation.impact ?? 'unknown',
      selector: node.target.join(' ') || '(target unavailable)',
      description: violation.description,
      help: violation.help,
      helpUrl: violation.helpUrl,
      failureSummary: node.failureSummary ?? '(no failure summary provided)',
    })),
  ).sort((left, right) =>
    left.ruleId.localeCompare(right.ruleId)
    || (IMPACT_ORDER[left.impact] ?? UNKNOWN_IMPACT_ORDER) - (IMPACT_ORDER[right.impact] ?? UNKNOWN_IMPACT_ORDER)
    || left.selector.localeCompare(right.selector)
    || left.description.localeCompare(right.description),
  );

  const report = findings.map((finding, index) => [
    `Finding ${index + 1}`,
    `Rule ID: ${finding.ruleId}`,
    `Impact: ${finding.impact}`,
    `Target selector: ${finding.selector}`,
    `Description: ${finding.description}`,
    `Help: ${finding.help}`,
    `helpUrl: ${finding.helpUrl}`,
    `Failure summary: ${finding.failureSummary}`,
  ].join('\n')).join('\n\n');

  expect(
    findings,
    `${context}: ${findings.length} WCAG 2.2 A/AA violation node(s).\n${report || 'No violations detected.'}`,
  ).toEqual([]);
}
