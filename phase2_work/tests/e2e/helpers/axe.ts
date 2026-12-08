import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

export async function expectNoWcag22AaViolations(page: Page, context: string, includeSelector?: string) {
  let builder = new AxeBuilder({ page }).withTags([...WCAG_22_AA_TAGS]);
  if (includeSelector) builder = builder.include(includeSelector);
  const results = await builder.analyze();
  const details = results.violations.flatMap(violation => violation.nodes.map(node => [
    `Rule ID: ${violation.id}`, `Impact: ${violation.impact ?? 'unknown'}`,
    `Target selector: ${node.target.join(', ') || '(unavailable)'}`, `Help: ${violation.help}`, `Help URL: ${violation.helpUrl}`,
  ].join('\n'))).join('\n\n');
  expect(results.violations, `${context}: ${results.violations.length} WCAG 2.2 AA violation(s) detected.\n${details}`).toEqual([]);
}
