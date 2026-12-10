export interface BudgetState {
  spentUsd: number;
  softCapUsd: number;
  hardCapUsd: number;
}

export type BudgetDecision = 'OK' | 'SOFT_CAP';

export function assertBudgetAllowed(budget: BudgetState): BudgetDecision {
  if (budget.spentUsd >= budget.hardCapUsd) {
    throw new Error('BUDGET_HARD_CAP_EXCEEDED');
  }
  if (budget.spentUsd >= budget.softCapUsd) {
    return 'SOFT_CAP';
  }
  return 'OK';
}
