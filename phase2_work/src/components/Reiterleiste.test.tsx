import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { Reiterleiste, type Reiter } from './Reiterleiste';

const REITER: readonly Reiter<'profil' | 'einstellungen' | 'statistik'>[] = [
  { id: 'profil', beschriftung: 'Profil' },
  { id: 'einstellungen', beschriftung: 'Einstellungen' },
  { id: 'statistik', beschriftung: 'Statistik' },
];

describe('Reiterleiste accessibility contract', () => {
  it('exposes a named tablist, one selected tab, roving tabindex, and a linked panel', () => {
    const onChange = vi.fn();
    render(
      <>
        <Reiterleiste name="profil" reiter={REITER} aktiv="profil" aufWechsel={onChange} />
        <section
          id="profil-profil-inhalt"
          role="tabpanel"
          aria-labelledby="profil-profil"
          tabIndex={0}
        >
          Profilinhalt
        </section>
      </>,
    );

    const tablist = screen.getByRole('tablist');
    const selected = screen.getByRole('tab', { name: 'Profil' });
    const settings = screen.getByRole('tab', { name: 'Einstellungen' });
    expect(tablist).toHaveAttribute('aria-label');
    expect(tablist.getAttribute('aria-label')).not.toBe('');
    expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(selected).toHaveAttribute('tabindex', '0');
    expect(settings).toHaveAttribute('aria-selected', 'false');
    expect(settings).toHaveAttribute('tabindex', '-1');
    expect(selected).toHaveAttribute('aria-controls', 'profil-profil-inhalt');
    expect(screen.getByRole('tabpanel', { name: 'Profil' })).toBeInTheDocument();
  });

  it('moves focus and requests selection with Arrow, Home, and End keys', () => {
    const onChange = vi.fn();
    render(<Reiterleiste name="profile" reiter={REITER} aktiv="profil" aufWechsel={onChange} />);

    const profile = screen.getByRole('tab', { name: 'Profil' });
    const settings = screen.getByRole('tab', { name: 'Einstellungen' });
    const statistics = screen.getByRole('tab', { name: 'Statistik' });

    profile.focus();
    fireEvent.keyDown(profile, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('einstellungen');
    expect(settings).toHaveFocus();

    fireEvent.keyDown(settings, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('statistik');
    expect(statistics).toHaveFocus();

    fireEvent.keyDown(statistics, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('statistik');
    expect(statistics).toHaveFocus();

    fireEvent.keyDown(statistics, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('profil');
    expect(profile).toHaveFocus();

    fireEvent.keyDown(profile, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('statistik');
    expect(statistics).toHaveFocus();
  });
});
