/**
 * S4.3: the grant card on the admin user page, rendered to static HTML. Not a pixel check: it proves the card renders without
 * throwing in the states that matter (empty, stocked, with history) and that the facts an admin needs are in the markup.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api/modules/billing/actions', () => ({ grantEntitlementAction: async () => ({}) }));

import type { EntitlementRow, LedgerRow } from '@Gezalink/api/modules/billing';
import { EntitlementsCard } from './EntitlementsCard';

const NOW = new Date('2026-12-03T10:00:00Z');
const html = (stock: EntitlementRow[], ledger: LedgerRow[]) =>
  renderToStaticMarkup(createElement(EntitlementsCard, { userId: 'u1', userName: 'Selam Bekele', stock, ledger, now: NOW }));

const row = (over: Partial<EntitlementRow>): EntitlementRow => ({
  id: crypto.randomUUID(), kind: 'listing_slot', category: 'residential', purpose: 'rent', duration_days: 30, source: 'order', status: 'available',
  consumed_by_listing_id: null, listing_title: null, consumed_at: null, valid_until: null, created_at: '2026-12-01T08:00:00.000Z', order_reference: null, ...over,
});

describe('EntitlementsCard', () => {
  it('an empty member: four zeroes, the grant form, and "Nothing yet" twice', () => {
    const out = html([], []);
    expect(out).toContain('Selam Bekele');
    expect(out.match(/none available/g)).toHaveLength(4);
    expect(out.match(/Nothing yet\./g)).toHaveLength(2);
    expect(out).toContain('aria-label="Grant stock"');
    expect(out).toContain('aria-label="Reason"');
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*>(?:<[^>]*>)* ?Grant<\/button>/);
    expect(out).toContain('Category'); // a listing slot is the default kind
  });

  it('shows stock with its source, status, end and where it went, and the history with who did it', () => {
    const out = html(
      [
        row({ source: 'order', order_reference: 'AB23CD', valid_until: null }),
        row({ source: 'credit', status: 'revoked' }),
        row({ id: 'used', kind: 'boost_premium', category: null, purpose: null, duration_days: 7, source: 'grant', status: 'consumed', listing_title: 'Two bedroom in Bole' }),
        row({ kind: 'refresh', category: null, purpose: null, duration_days: null, source: 'grant', valid_until: '2026-12-31T20:59:59.999Z' }),
      ],
      [{ id: 'g1', entitlement_id: 'e1', event: 'granted', actor_id: 'a', actor_name: 'Hana Admin', listing_id: null, at: '2026-12-02T09:00:00.000Z', note: 'goodwill after the outage', kind: 'refresh', source: 'grant' }],
    );
    expect(out).toContain('Order AB23CD');
    expect(out).toContain('Two bedroom in Bole');
    expect(out).toContain('Withdrawn');
    expect(out).toContain('Used');
    expect(out).toContain('Residential · Rent · 30 days');
    expect(out).toContain('Hana Admin');
    expect(out).toContain('goodwill after the outage');
    expect(out).toContain('2026-12-31');
    expect(out).toContain('next runs out 2026-12-31'); // the refresh with an end
    expect(out).toContain('does not run out'); // the bought slot
  });
});
