/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  mapOfferThreadRow,
  mapOwnerOfferRow,
  nextOffersCursor,
  type OfferThreadRow,
  type OwnerOfferRow,
} from '../offers-map';

function ownerRow(overrides: Partial<OwnerOfferRow> = {}): OwnerOfferRow {
  return {
    id: 'o1',
    listing_id: 'l1',
    current_amount: '12000',
    status: 'awaiting_owner',
    last_actor_role: 'tenant',
    occupant_count: 2,
    move_in_date: '2026-09-01',
    move_in_end_date: null,
    updated_at: '2026-08-09T06:35:00Z',
    backup_queued_at: null,
    tenant_name: 'Sara T.',
    listing_title: 'Bole 2BR',
    listing_price: '15000',
    ...overrides,
  };
}

test('mapOwnerOfferRow maps snake_case row → camelCase domain, preserving money as strings', () => {
  const mapped = mapOwnerOfferRow(ownerRow());
  assert.deepEqual(mapped, {
    id: 'o1',
    listingId: 'l1',
    currentAmount: '12000',
    status: 'awaiting_owner',
    lastActorRole: 'tenant',
    occupantCount: 2,
    moveInDate: '2026-09-01',
    moveInEndDate: null,
    updatedAt: '2026-08-09T06:35:00Z',
    backupQueuedAt: null,
    tenantName: 'Sara T.',
    listingTitle: 'Bole 2BR',
    listingPrice: '15000',
  });
  // Money must stay a string (no-float rule) — never coerced to a JS number.
  assert.equal(typeof mapped.currentAmount, 'string');
});

test('nextOffersCursor returns null on a short (final) page', () => {
  const items = [mapOwnerOfferRow(ownerRow())]; // 1 < pageSize
  assert.equal(nextOffersCursor(items, 20), null);
});

test('nextOffersCursor returns the last row (updatedAt, id) on a full page', () => {
  const items = Array.from({ length: 3 }, (_, i) =>
    mapOwnerOfferRow(ownerRow({ id: `o${i}`, updated_at: `2026-08-0${i + 1}T00:00:00Z` })),
  );
  assert.deepEqual(nextOffersCursor(items, 3), { updatedAt: '2026-08-03T00:00:00Z', id: 'o2' });
});

test('mapOfferThreadRow maps the thread + event history and coerces booleans', () => {
  const row: OfferThreadRow = {
    id: 'o1',
    listing_id: 'l1',
    listing_title: 'Bole 2BR',
    listing_price: '15000',
    is_high_value: false,
    tenant_id: 't1',
    tenant_name: 'Sara T.',
    owner_id: 'b1', // resolved counterparty (broker on managed listings)
    advisor_name: null,
    occupant_count: 2,
    move_in_date: '2026-09-01',
    move_in_end_date: '2026-09-15',
    lease_duration_months: 12,
    occupant_type: 'family',
    has_pets: true,
    initial_amount: '11000',
    current_amount: '12000',
    status: 'awaiting_owner',
    last_actor_role: 'tenant',
    backup_queued_at: null,
    viewer_role: 'owner',
    events: [
      { id: 'e1', actor_role: 'tenant', type: 'offer', amount: '11000', created_at: '2026-08-01T00:00:00Z' },
      { id: 'e2', actor_role: 'tenant', type: 'counter', amount: '12000', created_at: '2026-08-02T00:00:00Z' },
    ],
  };
  const t = mapOfferThreadRow(row);
  assert.equal(t.viewerRole, 'owner');
  assert.equal(t.hasPets, true);
  assert.equal(t.isHighValue, false);
  assert.equal(t.leaseDurationMonths, 12);
  assert.equal(t.events.length, 2);
  assert.deepEqual(t.events[1], {
    id: 'e2',
    actorRole: 'tenant',
    type: 'counter',
    amount: '12000',
    createdAt: '2026-08-02T00:00:00Z',
  });
});

test('mapOwnerOfferRow carries backup_queued_at through (B3 — suspended backup offer)', () => {
  const mapped = mapOwnerOfferRow(
    ownerRow({ status: 'accepted', backup_queued_at: '2026-08-20T09:00:00Z' }),
  );
  assert.equal(mapped.backupQueuedAt, '2026-08-20T09:00:00Z');
});

test('mapOfferThreadRow tolerates a missing events array', () => {
  const row = { events: undefined } as unknown as OfferThreadRow;
  const t = mapOfferThreadRow(row);
  assert.deepEqual(t.events, []);
});
