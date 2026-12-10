import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CoachGoalTracker, resolveCoachGoalsSnapshot } from './CoachGoalTracker';
import { klarStorage } from '../lib/userScopedStorage';

const ALL_COMPLETED = [
  { id: '1', title: 'Goal 1', completed: true },
  { id: '2', title: 'Goal 2', completed: true },
  { id: '3', title: 'Goal 3', completed: true },
];

const PARTIALLY_COMPLETED = [
  { id: '1', title: 'Goal 1', completed: true },
  { id: '2', title: 'Goal 2', completed: false },
  { id: '3', title: 'Goal 3', completed: false },
];

describe('resolveCoachGoalsSnapshot', () => {
  it('preserves streak when rolling over from a completed immediately preceding ISO week', () => {
    const saved = JSON.stringify({
      currentWeekId: '2026-W02',
      goals: ALL_COMPLETED,
      streak: 3,
      badges: 4,
    });
    // 2026-01-12 is Monday of 2026-W03
    const snapshot = resolveCoachGoalsSnapshot(saved, new Date(2026, 0, 12));
    expect(snapshot.weekId).toBe('2026-W03');
    expect(snapshot.rolledOver).toBe(true);
    expect(snapshot.streak).toBe(3);
    expect(snapshot.badges).toBe(4);
    expect(snapshot.goals.every(g => !g.completed)).toBe(true);
  });

  it('preserves streak across ISO year boundary (2025-W52 -> 2026-W01)', () => {
    const saved = JSON.stringify({
      currentWeekId: '2025-W52',
      goals: ALL_COMPLETED,
      streak: 2,
      badges: 2,
    });
    const snapshot = resolveCoachGoalsSnapshot(saved, new Date(2026, 0, 1));
    expect(snapshot.weekId).toBe('2026-W01');
    expect(snapshot.rolledOver).toBe(true);
    expect(snapshot.streak).toBe(2);
    expect(snapshot.badges).toBe(2);
  });

  it('resets streak to zero when at least one ISO week was skipped even if prior week was completed', () => {
    const saved = JSON.stringify({
      currentWeekId: '2026-W01',
      goals: ALL_COMPLETED,
      streak: 5,
      badges: 7,
    });
    // 2026-01-12 is Monday of 2026-W03 (skipped 2026-W02)
    const snapshot = resolveCoachGoalsSnapshot(saved, new Date(2026, 0, 12));
    expect(snapshot.weekId).toBe('2026-W03');
    expect(snapshot.rolledOver).toBe(true);
    expect(snapshot.streak).toBe(0);
    expect(snapshot.badges).toBe(7);
  });

  it('resets streak to zero when previous consecutive week was not fully completed', () => {
    const saved = JSON.stringify({
      currentWeekId: '2026-W02',
      goals: PARTIALLY_COMPLETED,
      streak: 2,
      badges: 3,
    });
    const snapshot = resolveCoachGoalsSnapshot(saved, new Date(2026, 0, 12));
    expect(snapshot.streak).toBe(0);
    expect(snapshot.badges).toBe(3);
  });
});

describe('CoachGoalTracker interaction', () => {
  beforeEach(() => {
    klarStorage.removeItem('klar_coach_goals');
  });

  it('shows celebration when all goals are completed and dismisses it immediately when one is unchecked', async () => {
    render(<CoachGoalTracker />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(3);

    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    fireEvent.click(buttons[2]!);

    expect(screen.getByText('Wochenziel erreicht!')).toBeInTheDocument();
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByText('Wochen-Streak').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Erfolgs-Badges').nextElementSibling).toHaveTextContent('1');

    fireEvent.click(buttons[2]!);

    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByText('Wochen-Streak').nextElementSibling).toHaveTextContent('0');
    expect(screen.getByText('Erfolgs-Badges').nextElementSibling).toHaveTextContent('0');
    await waitFor(() => {
      expect(screen.queryByText('Wochenziel erreicht!')).not.toBeInTheDocument();
    });
  });
});
