// dec-13 R5.3 F5: the first render of a component that asks "is messaging on?" must not depend on what the shared query cache already holds.
//
// The bug: `useMessagingEnabled` returned the cached answer straight away. The listing page's contact card hydrates after the header, so
// when the header's flag request had resolved first, the card's first CLIENT render saw `true` and drew the "Message" button while the
// server HTML (empty cache) had none: React error #418 on public listing pages, intermittent because it was a race.
//
// React hydrates a component with the SERVER snapshot of `useSyncExternalStore`, and `renderToString` is the server render, so asserting
// "a primed cache renders the same HTML as an empty one" pins exactly the property hydration needs.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@Gezalink/api/modules/engagement/actions', () => ({ getUnreadCountAction: vi.fn() }));
vi.mock('@/lib/flag-actions', () => ({ messagingEnabledAction: vi.fn(async () => true) }));
vi.mock('@/stores/auth', () => ({ useAuthStore: (select: (s: { userId: string | null }) => unknown) => select({ userId: null }) }));

import { useMessagingEnabled } from './use-inbox-unread';

function Probe() {
  return createElement('span', null, useMessagingEnabled() ? 'ON' : 'OFF');
}

function render(prime: boolean): string {
  const qc = new QueryClient();
  if (prime) qc.setQueryData(['flag', 'v2_messaging'], true);
  return renderToString(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
}

describe('useMessagingEnabled (F5)', () => {
  it('renders OFF with an empty cache, as the server does', () => {
    expect(render(false)).toContain('OFF');
  });

  it('renders the same HTML when another component already cached the flag as on', () => {
    expect(render(true)).toBe(render(false));
    expect(render(true)).toContain('OFF');
  });
});
