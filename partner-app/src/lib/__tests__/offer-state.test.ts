/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  closedNotice,
  closedWithoutRejection,
  isBackupOffer,
  isDealReady,
  isMyTurn,
  isOfferClosed,
  isOfferOpen,
  offerBucket,
  offerStatusBadge,
} from '../offer-state';
import type { OfferState } from '@/types';

const ALL: OfferState[] = ['draft', 'submitted', 'countered', 'accepted', 'rejected', 'withdrawn', 'expired', 'fell_through'];

test('the broker owes a move on `submitted` only; `countered` waits on the customer', () => {
  assert.equal(isMyTurn('submitted'), true);
  for (const s of ALL.filter((x) => x !== 'submitted')) assert.equal(isMyTurn(s), false, s);
});

test('open vs closed: draft / submitted / countered are open, accepted counts as closed to negotiation', () => {
  assert.deepEqual(ALL.filter(isOfferOpen), ['draft', 'submitted', 'countered']);
  assert.equal(isOfferClosed('accepted'), true);
  assert.equal(isOfferClosed('submitted'), false);
});

test('bucket: pending / accepted / declined, and an unknown future state is filed as closed', () => {
  assert.equal(offerBucket('submitted'), 'pending');
  assert.equal(offerBucket('countered'), 'pending');
  assert.equal(offerBucket('accepted'), 'accepted');
  for (const s of ['rejected', 'withdrawn', 'fell_through', 'expired'] as const) assert.equal(offerBucket(s), 'declined', s);
  assert.equal(offerBucket('something_new' as OfferState), 'declined');
});

test('a deal can start only from an accepted offer that is not a backup', () => {
  assert.equal(isDealReady('accepted', null), true);
  assert.equal(isDealReady('accepted', '2026-08-20T09:00:00Z'), false);
  for (const s of ALL.filter((x) => x !== 'accepted')) assert.equal(isDealReady(s, null), false, s);
  assert.equal(isBackupOffer('accepted', '2026-08-20T09:00:00Z'), true);
  assert.equal(isBackupOffer('submitted', '2026-08-20T09:00:00Z'), false);
});

test('badge: turn, ghost derived from the flag, backup never reads as a live Accepted', () => {
  assert.deepEqual(offerStatusBadge('submitted', false, null, null), { label: 'Action needed', tone: 'warning' });
  // A quiet submitted offer keeps its turn (ghost is a flag, not a state).
  assert.deepEqual(offerStatusBadge('submitted', true, null, null), { label: 'Action needed', tone: 'warning' });
  assert.deepEqual(offerStatusBadge('countered', false, null, null), { label: 'Awaiting tenant', tone: 'neutral' });
  assert.deepEqual(offerStatusBadge('countered', true, null, null), { label: 'Following up', tone: 'warning' });
  assert.deepEqual(offerStatusBadge('accepted', false, null, null), { label: 'Accepted', tone: 'success' });
  assert.equal(offerStatusBadge('accepted', false, null, '2026-08-20T09:00:00Z').tone, 'info');
});

test('badge: a rejection another offer caused reads Closed, a real rejection Declined', () => {
  assert.equal(offerStatusBadge('rejected', false, 'competing_offer_won', null).label, 'Closed');
  assert.equal(offerStatusBadge('rejected', false, 'listing_unavailable', null).label, 'Closed');
  assert.equal(offerStatusBadge('rejected', false, 'rejected_by_property', null).label, 'Declined');
  assert.equal(offerStatusBadge('rejected', false, null, null).label, 'Declined');
  assert.equal(closedWithoutRejection('requirement_closed'), true);
  assert.equal(closedWithoutRejection('ghost_exit'), false);
});

test('badge never throws on a state this build does not know (a newer server)', () => {
  assert.deepEqual(offerStatusBadge('brand_new' as OfferState, false, null, null), { label: 'Offer', tone: 'neutral' });
});

test('closed notice explains why the actions are gone, and stays silent otherwise', () => {
  assert.match(closedNotice('rejected', 'competing_offer_won') ?? '', /another offer/);
  assert.match(closedNotice('rejected', 'rejected_by_property') ?? '', /declined/);
  assert.match(closedNotice('withdrawn', 'customer_withdrew') ?? '', /withdrew/);
  assert.equal(closedNotice('submitted', null), null);
  assert.equal(closedNotice('accepted', null), null);
});
