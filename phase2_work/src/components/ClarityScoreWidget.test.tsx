import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { ClarityScoreWidget } from './ClarityScoreWidget';

vi.mock('../lib/userScopedStorage', () => ({
  klarStorage: {
    getItem: () => null,
  },
}));

class ResizeObserverStub {
  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element): void {
    const size = {
      inlineSize: 720,
      blockSize: 240,
    } as ResizeObserverSize;

    const contentRect = {
      x: 0,
      y: 0,
      width: 720,
      height: 240,
      top: 0,
      right: 720,
      bottom: 240,
      left: 0,
      toJSON: () => ({}),
    } as DOMRectReadOnly;

    const entry = {
      target,
      contentRect,
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size],
    } as unknown as ResizeObserverEntry;

    queueMicrotask(() => {
      this.callback([entry], this as unknown as ResizeObserver);
    });
  }

  unobserve(target: Element): void {
    void target;
  }

  disconnect(): void {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ClarityScoreWidget Recharts runtime', () => {
  it('renders the real Recharts area chart with a measured container', async () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);

    const { container } = render(
      <div style={{ width: '720px', height: '320px' }}>
        <ClarityScoreWidget />
      </div>,
    );

    await waitFor(() => {
      const surface = container.querySelector('svg.recharts-surface');

      expect(surface).not.toBeNull();
      expect(surface?.querySelector('path.recharts-area-curve')).not.toBeNull();
    });
  });
});
