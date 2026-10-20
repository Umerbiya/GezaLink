/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildAgreementDraftPayload,
  buildAgreementPhotoArgs,
  buildCaptureSignedRequest,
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

test('a draft stored by an older build (lead + listing, no offer) is dropped to no offer and refused', () => {
  const stored = normalizeStoredDraft({ clientDraftId: 'd0', listingId: 'L1', leadId: 'LD1' });
  assert.equal(stored.offerId, null);
  for (const k of ['leadId', 'listingId', 'legacyLeadId', 'legacyListingId']) assert.equal(k in stored, false, k);
  assert.throws(() => buildAgreementDraftPayload(stored), /accepted offer is required/);
});

test('normalizeStoredDraft leaves a current draft untouched', () => {
  const current = draft();
  const stored = normalizeStoredDraft({ ...current });
  assert.equal(stored.offerId, OFFER);
  assert.equal(stored.ownerName, 'Abel K.');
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

test('the one-sitting capture request is keyed by the offer and the draft id, with the serial normalised', () => {
  const r = buildCaptureSignedRequest(draft(), 'agreements/a1/photo.webp', ' gz-1 ', '2026-10-07T09:00:00.000Z');
  assert.equal(r.p_offer_id, OFFER);
  assert.equal(r.p_client_draft_id, 'd1');
  assert.equal(r.p_photo_key, 'agreements/a1/photo.webp');
  assert.equal(r.p_code_serial, 'GZ-1');
  assert.equal((r.p_payload as Record<string, unknown>).signed_at, '2026-10-07T09:00:00.000Z');
  assert.equal('offer_id' in r.p_payload, false);
});

test('the one-sitting capture refuses a blank serial before anything is uploaded', () => {
  assert.throws(() => buildCaptureSignedRequest(draft(), 'k', '  ', 'x'), /code_required/);
});
