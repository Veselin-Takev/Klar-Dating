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

async function waitForStableVisualState(page: Page) {
  // Public legal/contract entry points may be rendered without the React app
  // root and therefore without ThemeProvider. They still receive the full Axe scan.
  if (await page.locator('#root').count() > 0) {
    await expect.poll(
      () => page.locator('html').evaluate(root =>
        root.classList.contains('light') || root.classList.contains('dark'),
      ),
      { message: 'ThemeProvider must apply a theme before the WCAG scan' },
    ).toBe(true);
  }

  await page.evaluate(async () => {
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const isRunningFiniteAnimation = (animation: Animation) => {
      const timing = animation.effect?.getComputedTiming();
      return animation.playState === 'running'
        && timing !== undefined
        && Number.isFinite(timing.endTime);
    };

    for (let attempt = 0; attempt < 20; attempt += 1) {
      await nextFrame();
      const runningAnimations = document.getAnimations().filter(isRunningFiniteAnimation);

      if (runningAnimations.length > 0) {
        await Promise.all(runningAnimations.map(animation => animation.finished.catch(() => undefined)));
        continue;
      }

      // Require a second clean frame so animations started by the preceding
      // React commit are also observed. Infinite animations do not block scans.
      await nextFrame();
      if (!document.getAnimations().some(isRunningFiniteAnimation)) return;
    }

    throw new Error('Finite CSS/Web Animations did not settle before the WCAG scan.');
  });

  // Motion may drive opacity/transform through requestAnimationFrame and inline
  // style updates that are not exposed by document.getAnimations(). Keep the
  // full page scan fail-closed until the rendered document has a quiet style state.
  await page.evaluate(async () => {
    const observedRoot = document.documentElement;
    const quietWindowMs = 1_200;
    const maxWaitMs = 10_000;
    const startedAt = performance.now();
    let lastMutationAt = startedAt;
    const observer = new MutationObserver(records => {
      if (records.some(record => record.attributeName === 'style' || record.attributeName === 'class')) {
        lastMutationAt = performance.now();
      }
    });
    observer.observe(observedRoot, {
      attributes: true,
      attributeFilter: ['class', 'style'],
      subtree: true,
    });

    const hasRunningFiniteAnimation = () => document.getAnimations().some(animation => {
      const timing = animation.effect?.getComputedTiming();
      return animation.playState === 'running'
        && timing !== undefined
        && Number.isFinite(timing.endTime);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          const motionIsQuiet = performance.now() - lastMutationAt >= quietWindowMs;
          if (!hasRunningFiniteAnimation() && motionIsQuiet) {
            resolve();
            return;
          }
          if (performance.now() - startedAt > maxWaitMs) {
            reject(new Error('Motion-driven style updates did not settle before the WCAG scan.'));
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    } finally {
      observer.disconnect();
    }
  });
}

export async function expectNoWcag22AaViolations(page: Page, context: string) {
  await waitForStableVisualState(page);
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
