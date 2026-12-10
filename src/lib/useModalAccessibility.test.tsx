import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useModalAccessibility } from './useModalAccessibility';

function TestModal({ onClose }: { onClose: () => void }) {
  const { dialogRef } = useModalAccessibility<HTMLDivElement>(onClose, true);
  const [value, setValue] = useState('');
  return (
    <div ref={dialogRef} role="dialog" tabIndex={-1}>
      <button type="button" onClick={onClose}>Close</button>
      <input
        aria-label="Email"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </div>
  );
}

describe('useModalAccessibility', () => {
  it('does not steal focus when parent passes an inline onClose and state updates', () => {
    const onClose = vi.fn();
    function Wrapper() {
      const [, setTick] = useState(0);
      return (
        <TestModal
          onClose={() => {
            setTick((n) => n + 1);
            onClose();
          }}
        />
      );
    }

    render(<Wrapper />);
    const input = screen.getByLabelText('Email');
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'a@b.de' } });
    expect(document.activeElement).toBe(input);
  });

  it('closes on Escape even when focus is outside the dialog element', () => {
    const onClose = vi.fn();
    render(<TestModal onClose={onClose} />);
    document.body.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
