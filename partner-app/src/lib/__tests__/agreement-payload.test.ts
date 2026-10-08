/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildAgreementDraftPayload,
  buildAgreementPhotoArgs,
  normalizeCodeSerial,
  normalizeStoredDraft,
  type LocalAgreementDraft,
} from '../agreement-payload';

const OFFER = '5f0c1d3a-0000-4000-8000-000000000001';

function draft(over: Partial<LocalAgreementDraft> = {}): LocalAgreementDraft {
  return {
    clientDraftId: 'd1',
    offerId: OFFER,
    ownerName: 'Abel K.',
    ownerPhone: '+251911000002',
    tenantName: 'Sara T.',
    tenantPhone: '+251911000001',
    agreedAmount: '12000',
    deviceFilledAt: '2026-10-07T08:00:00.000Z',
    pendingSync: true,
    updatedAt: '2026-10-07T08:00:00.000Z',
    ...over,
  };
}

test('the draft payload names the offer ONLY: no requirement, no listing, and no legacy lead id', () => {
  const p = buildAgreementDraftPayload(draft());
  assert.equal(p.offer_id, OFFER);
  for (const k of ['lead_id', 'requirement_id', 'listing_id']) assert.equal(k in p, false, k);
  assert.equal(p.agreed_amount, '12000');
  assert.equal(p.device_filled_at, '2026-10-07T08:00:00.000Z');
});

test('a draft with no offer cannot be saved', () => {
  assert.throws(() => buildAgreementDraftPayload(draft({ offerId: null })), /accepted offer is required/);
});

test('a draft written by an older build is sent in its legacy shape so the server can map it', () => {
  const stored = normalizeStoredDraft({
    clientDraftId: 'd0',
    listingId: 'L1',
    leadId: 'LD1',
    ownerName: 'Abel K.',
    deviceFilledAt: '2026-09-01T00:00:00.000Z',
    pendingSync: true,
    updatedAt: '2026-09-01T00:00:00.000Z',
  });
  const p = buildAgreementDraftPayload(stored);
  assert.equal(p.lead_id, 'LD1');
  assert.equal(p.listing_id, 'L1');
  assert.equal('offer_id' in p, false);
});

test('normalizeStoredDraft renames the legacy keys and never invents an offer', () => {
  const stored = normalizeStoredDraft({ clientDraftId: 'd0', listingId: 'L1', leadId: 'LD1' });
  assert.equal(stored.offerId, null);
  assert.equal(stored.legacyLeadId, 'LD1');
  assert.equal(stored.legacyListingId, 'L1');
  assert.equal('leadId' in stored, false);
  assert.equal('listingId' in stored, false);
});

test('normalizeStoredDraft leaves a current draft untouched', () => {
  const current = draft();
  const stored = normalizeStoredDraft({ ...current });
  assert.equal(stored.offerId, OFFER);
  assert.equal(stored.legacyLeadId, null);
  assert.equal(stored.ownerName, 'Abel K.');
});

test('a legacy lead without a listing is not enough to send', () => {
  assert.throws(
    () => buildAgreementDraftPayload(normalizeStoredDraft({ clientDraftId: 'd0', leadId: 'LD1' })),
    /accepted offer is required/,
  );
});

test('the photo call carries the serial printed on the form, trimmed and upper-cased', () => {
  assert.deepEqual(buildAgreementPhotoArgs('A1', 'agreements/A1/x.webp', ' gz-2026-000123 '), {
    p_agreement_id: 'A1',
    p_storage_path: 'agreements/A1/x.webp',
    p_file_hash: null,
    p_code_serial: 'GZ-2026-000123',
  });
});

test('a photo without a serial is refused client-side', () => {
  for (const blank of ['', '   ']) assert.throws(() => buildAgreementPhotoArgs('A1', 'k', blank), /code_required/);
  assert.equal(normalizeCodeSerial('  ab-1 '), 'AB-1');
});
