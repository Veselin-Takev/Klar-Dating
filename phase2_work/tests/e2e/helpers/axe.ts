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

export async function expectNoWcag22AaViolations(page: Page, context: string) {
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
