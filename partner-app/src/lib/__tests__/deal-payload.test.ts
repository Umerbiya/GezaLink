/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCloseDealRequest, buildResubmitDealRequest } from '../deal-payload';
import type { DealClosureValues } from '@/types';

const OFFER = '5f0c1d3a-0000-4000-8000-000000000001';

function values(over: Partial<DealClosureValues> = {}): DealClosureValues {
  return {
    closing_price: '12500.5',
    contract_type: 'rental',
    buyer_name: '  Sara Tesfaye ',
    buyer_phone: ' +251911000001',
    seller_name: 'Abel K.',
    seller_phone: '+251911000002 ',
    payment_channel: 'bank_transfer',
    payment_account_id: 'acct-1',
    payment_reference: ' TXN-1 ',
    documents: ['deals/documents/a.webp'],
    remarks: '   ',
    agreement_code: ' gz-2026-000123 ',
    ...over,
  };
}

test('the request is keyed by the offer: p_offer_id, never p_lead_id', () => {
  const r = buildCloseDealRequest(OFFER, values());
  assert.equal(r.p_offer_id, OFFER);
  assert.equal('p_lead_id' in r, false);
});

test('an offer id is required — no missing, empty or blank id reaches the server', () => {
  for (const bad of [undefined, null, '', '   ']) {
    assert.throws(() => buildCloseDealRequest(bad, values()), /accepted offer is required/);
  }
});

test('the serial is trimmed and upper-cased; text is trimmed; blank remarks become null', () => {
  const { p_payload: p } = buildCloseDealRequest(OFFER, values());
  assert.equal(p.agreement_code, 'GZ-2026-000123');
  assert.equal(p.buyer_name, 'Sara Tesfaye');
  assert.equal(p.payment_reference, 'TXN-1');
  assert.equal(p.remarks, null);
});

test('the closing price goes over the wire as a decimal string, never a float', () => {
  const { p_payload: p } = buildCloseDealRequest(OFFER, values({ closing_price: '12500.5' }));
  assert.equal(p.closing_price, '12500.50');
  assert.equal(typeof p.closing_price, 'string');
});

test('a resubmit is keyed by the deal and sends only the fields that were filled', () => {
  const r = buildResubmitDealRequest(OFFER, { closing_price: '', payment_reference: ' TXN-9 ', remarks: '  ' });
  assert.equal(r.p_deal_id, OFFER);
  assert.deepEqual(r.p_payload, { payment_reference: 'TXN-9' });
});

test('a resubmit price goes over the wire as a decimal string; a missing deal id is refused', () => {
  const r = buildResubmitDealRequest(OFFER, { closing_price: '9000.5', payment_reference: '', remarks: '' });
  assert.equal(r.p_payload.closing_price, '9000.50');
  assert.throws(() => buildResubmitDealRequest('  ', { closing_price: '', payment_reference: '', remarks: '' }), /deal is required/);
});

test('a blank serial is omitted from the request (capturer-closer path), never sent as ""', () => {
  const p = buildCloseDealRequest(OFFER, values({ agreement_code: '   ' })).p_payload as Record<string, unknown>;
  assert.equal('agreement_code' in p, false);
});
