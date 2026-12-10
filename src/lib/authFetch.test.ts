import { afterEach, describe, expect, it, vi } from 'vitest';

const authMocks = vi.hoisted(() => ({
  currentUser: {
    uid: 'user-1',
    getIdToken: vi.fn(async () => 'header.payload.signature'),
  } as { uid: string; getIdToken: () => Promise<string> } | null,
}));

vi.mock('./firebase', () => ({
  auth: {
    get currentUser() {
      return authMocks.currentUser;
    },
  },
}));

import { installAuthFetch } from './authFetch';

describe('installAuthFetch', () => {
  const originalFetchDescriptor = Object.getOwnPropertyDescriptor(window, 'fetch');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalFetchDescriptor) {
      Object.defineProperty(window, 'fetch', originalFetchDescriptor);
    }
  });

  it('wraps a configurable getter-only window.fetch (AI Studio preview iframe) without warnings', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const underlyingFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    Object.defineProperty(window, 'fetch', {
      get: () => underlyingFetch,
      configurable: true,
      enumerable: true,
    });

    installAuthFetch();

    expect(warnSpy).not.toHaveBeenCalled();

    await window.fetch('/api/account/status');
    expect(underlyingFetch).toHaveBeenCalledTimes(1);
    const [, init] = underlyingFetch.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer header.payload.signature');
  });

  it('does not attach Authorization headers to cross-origin requests', async () => {
    const underlyingFetch = vi.fn(async () => new Response('ok', { status: 200 }));
    Object.defineProperty(window, 'fetch', {
      value: underlyingFetch,
      writable: true,
      configurable: true,
    });

    installAuthFetch();
    await window.fetch('https://example.com/api/data');

    expect(underlyingFetch).toHaveBeenCalledTimes(1);
    const [, init] = underlyingFetch.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(init).toBeUndefined();
  });
});
