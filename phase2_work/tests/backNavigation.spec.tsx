import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import i18n from '../src/i18n/config';
import { BackNavigation } from '../src/components/BackNavigation';

function Destination() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

describe('accessible back navigation', () => {
  it('uses safe fallback on a direct entry', () => {
    render(<MemoryRouter initialEntries={['/klar-plus']}>
      <BackNavigation fallback="/profile" />
      <Routes><Route path="*" element={<Destination />} /></Routes>
    </MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('actions.back') }));
    expect(screen.getByTestId('location')).toHaveTextContent('/profile');
  });

  it('retains unsaved changes when user cancels inline confirmation', () => {
    render(<MemoryRouter initialEntries={['/settings']}>
      <BackNavigation fallback="/profile" dirty />
      <Routes><Route path="*" element={<Destination />} /></Routes>
    </MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('actions.back') }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('actions.stay') }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/settings');
  });

  it('discards unsaved changes when user confirms discard', () => {
    render(<MemoryRouter initialEntries={['/settings']}>
      <BackNavigation fallback="/profile" dirty />
      <Routes><Route path="*" element={<Destination />} /></Routes>
    </MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('actions.back') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('actions.discard') }));
    expect(screen.getByTestId('location')).toHaveTextContent('/profile');
  });
});