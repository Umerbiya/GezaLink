/**
 * S3.4: the verification queue and detail views rendered to static HTML with realistic data. Not a pixel check: it proves each view
 * renders without throwing for every tab and state, and that the facts a moderator needs are in the markup (the document, the
 * name comparison, the evidence, the history, the actions the document's status allows).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api', () => ({ errorMessage: String }));
vi.mock('@Gezalink/api/modules/identity/actions', () => ({
  approveVerificationAction: async () => ({}),
  rejectVerificationAction: async () => ({}),
  revokeVerificationAction: async () => ({}),
}));

import type { VerificationDetail, VerificationQueue } from '@Gezalink/api/modules/identity';
import { VerificationDetailView } from './VerificationDetailView';
import { VerificationQueueView, queueHref } from './VerificationQueueView';

const counts = { pending: 3, approved: 10, rejected: 2, revoked: 1, expiring: 2 };
const now = Date.now();
const day = (n: number) => new Date(now + n * 86_400_000).toISOString().slice(0, 10);
const row = (over: Partial<VerificationQueue['rows'][number]> = {}): VerificationQueue['rows'][number] => ({
  verification_id: '20000000-0000-0000-0000-000000000001', kind: 'identity', status: 'submitted', profile_id: 'p1', profile_name: 'Abebe Kebede Tadesse',
  account_type: 'individual', agency_name: null, document_type: 'national_id', document_no: 'ET-123456', name_on_document: 'Abebe Kebede',
  expires_on: null, evidence_count: 2, submitted_at: new Date(now - 50 * 3_600_000).toISOString(), decided_at: null, decided_by_name: null,
  reason_code: null, resubmission: false, name_match: 'partial', ...over,
});
const queue = (tab: VerificationQueue['tab'], rows: VerificationQueue['rows']): VerificationQueue => ({ tab, rows, total: rows.length, page: 1, page_size: 25 });
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe('VerificationQueueView', () => {
  it('shows the document, the person, the name comparison, the age and a Review link on the pending tab', () => {
    const out = html(createElement(VerificationQueueView, { queue: queue('pending', [row({ resubmission: true })]), counts, tab: 'pending', kind: null }));
    expect(out).toContain('ID check');
    expect(out).toContain('National ID');
    expect(out).toContain('ET-123456');
    expect(out).toContain('2 files');
    expect(out).toContain('Abebe Kebede Tadesse');
    expect(out).toContain('Names partly match');
    expect(out).toContain('Resubmitted');
    expect(out).toContain('2d 2h');
    expect(out).toContain('href="/admin/verifications/20000000-0000-0000-0000-000000000001"');
    expect(out).toContain('Review');
    for (const label of ['Pending', 'Approved', 'Ending soon', 'Rejected', 'Revoked']) expect(out).toContain(label);
  });

  it('a licence names the agency and compares with it', () => {
    const out = html(createElement(VerificationQueueView, {
      queue: queue('pending', [row({ kind: 'business_license', document_type: 'trade_license', account_type: 'agency', agency_name: 'Habesha Homes', name_on_document: 'Habesha Homes PLC', name_match: 'match', expires_on: day(200) })]),
      counts, tab: 'pending', kind: 'business_license',
    }));
    expect(out).toContain('Business licence');
    expect(out).toContain('Trade licence');
    expect(out).toContain('Habesha Homes');
    expect(out).toContain('Names match');
  });

  it('shows when a document ends on the approved and ending-soon tabs, tinted when close', () => {
    const out = html(createElement(VerificationQueueView, {
      queue: queue('expiring', [row({ status: 'approved', expires_on: day(10), decided_at: new Date(now - 86_400_000).toISOString(), decided_by_name: 'Mulu Moderator' })]),
      counts, tab: 'expiring', kind: null,
    }));
    expect(out).toContain('Ends in 10 days');
    expect(out).toContain('Mulu Moderator');
    expect(out).toContain('text-amber-700');
    expect(out).toContain('href="/admin/verifications/20000000-0000-0000-0000-000000000001?tab=expiring"');
  });

  it('shows the reason in words on the rejected and revoked tabs, and says when it ended by itself', () => {
    const rejected = html(createElement(VerificationQueueView, {
      queue: queue('rejected', [row({ status: 'rejected', reason_code: 'name_mismatch', decided_at: new Date(now - 3_600_000).toISOString(), decided_by_name: 'Mulu Moderator' })]),
      counts, tab: 'rejected', kind: null,
    }));
    expect(rejected).toContain('Name does not match');
    expect(rejected).toContain('Mulu Moderator');
    const revoked = html(createElement(VerificationQueueView, {
      queue: queue('revoked', [row({ status: 'revoked', reason_code: 'expired', decided_at: new Date(now - 3_600_000).toISOString() })]),
      counts, tab: 'revoked', kind: null,
    }));
    expect(revoked).toContain('The document ended');
    expect(revoked).toContain('Ended on its own');
  });

  it('says what an empty tab means', () => {
    for (const [tab, text] of [['pending', 'Nothing waiting'], ['approved', 'No approved documents'], ['expiring', 'Nothing ends soon'], ['rejected', 'No rejected documents'], ['revoked', 'No revoked documents']] as const) {
      expect(html(createElement(VerificationQueueView, { queue: queue(tab, []), counts, tab, kind: null }))).toContain(text);
    }
  });

  it('pages and keeps the tab and kind in every link', () => {
    const q: VerificationQueue = { tab: 'approved', rows: [row({ status: 'approved' })], total: 60, page: 2, page_size: 25 };
    const out = html(createElement(VerificationQueueView, { queue: q, counts, tab: 'approved', kind: 'identity' }));
    expect(out).toContain('Page 2 of 3');
    expect(out).toContain('href="/admin/verifications?tab=approved&amp;kind=identity"');
    expect(out).toContain('href="/admin/verifications?tab=approved&amp;kind=identity&amp;page=3"');
    expect(queueHref('pending', null)).toBe('/admin/verifications');
    expect(queueHref('rejected', 'business_license', 2)).toBe('/admin/verifications?tab=rejected&kind=business_license&page=2');
  });
});

const evidence = (present = true) => [
  { key: 'verifications/p1/a.jpg', url: 'https://r2.test/get/a', present, type: 'image' as const },
  { key: 'verifications/p1/b.pdf', url: 'https://r2.test/get/b', present: true, type: 'pdf' as const },
];
const detail = (over: Partial<VerificationDetail> = {}, v: Partial<VerificationDetail['verification']> = {}): VerificationDetail => ({
  verification: {
    id: '20000000-0000-0000-0000-000000000001', kind: 'identity', status: 'submitted', document_type: 'national_id', document_no: 'ET-123456',
    name_on_document: 'Abebe Kebede', expires_on: day(400), evidence_count: 2, submitted_at: new Date(now - 7_200_000).toISOString(), decided_at: null,
    reason_code: null, note: null, tin: null, ...v,
  },
  subject: {
    profile_id: 'p1', full_name: 'Abebe Kebede Tadesse', account_type: 'individual', profile_status: 'active', member_since: '2025-03-01T00:00:00.000Z',
    agency_name: null, agency_license_number: null, phone_verified: true, trust_badges: ['phone_verified'], listings_live: 2,
  },
  history: [{ id: '20000000-0000-0000-0000-000000000001', kind: 'identity', status: 'submitted', document_type: 'national_id', document_no: 'ET-123456', name_on_document: 'Abebe Kebede', expires_on: null, evidence_count: 2, submitted_at: new Date(now).toISOString(), decided_at: null, reason_code: null, note: null }],
  evidence: evidence(),
  name_match: 'partial',
  ...over,
});

describe('VerificationDetailView', () => {
  it('shows the evidence, the document, the comparison and Approve / Reject for a waiting document', () => {
    const out = html(createElement(VerificationDetailView, { detail: detail(), backTab: 'pending' }));
    expect(out).toContain('ID check');
    expect(out).toContain('Waiting for review');
    expect(out).toContain('Verified Owner');
    expect(out).toContain('src="https://r2.test/get/a"');
    expect(out).toContain('href="https://r2.test/get/b"');
    expect(out).toContain('National ID');
    expect(out).toContain('ET-123456');
    expect(out).toContain('Abebe Kebede Tadesse');
    expect(out).toContain('Names partly match');
    expect(out).toContain('Approve');
    expect(out).toContain('Reject');
    expect(out).not.toContain('Revoke');
    expect(out).toContain('Live listings');
    expect(out).toContain('Phone verified'); // the badge held now
    expect(out).toContain('href="/admin/verifications"');
  });

  it('will not offer Approve when a file is missing, and says why', () => {
    const out = html(createElement(VerificationDetailView, { detail: detail({ evidence: evidence(false) }), backTab: 'pending' }));
    expect(out).toContain('File missing from storage');
    expect(out).toContain('cannot be approved');
    expect(out).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?<\/svg>\s*Approve/);
  });

  it('offers Revoke, not Approve or Reject, for an approved document, and shows the end date', () => {
    const out = html(createElement(VerificationDetailView, { detail: detail({}, { status: 'approved', decided_at: new Date(now).toISOString() }), backTab: 'approved' }));
    expect(out).toContain('Revoke');
    expect(out).not.toContain('>Approve<');
    expect(out).not.toContain('>Reject<');
    expect(out).toContain('Ends in 400 days');
    expect(out).toContain('href="/admin/verifications?tab=approved"');
  });

  it('offers nothing for a decided document, and shows the reason and note', () => {
    const out = html(createElement(VerificationDetailView, { detail: detail({}, { status: 'rejected', reason_code: 'unreadable', note: 'Back is cut off' }), backTab: 'rejected' }));
    expect(out).toContain('Rejected');
    expect(out).toContain('Unreadable');
    expect(out).toContain('Back is cut off');
    expect(out).not.toContain('>Approve<');
    expect(out).not.toContain('>Revoke<');
  });

  it('compares a licence with the agency and shows the registered name and the licence on the agency page', () => {
    const d = detail(
      {
        subject: { ...detail().subject, account_type: 'agency', agency_name: 'Habesha Homes', agency_license_number: 'AA/1/001', trust_badges: ['verified_agency', 'phone_verified'] },
        name_match: 'match',
      },
      { kind: 'business_license', document_type: 'trade_license', name_on_document: 'Habesha Homes PLC', tin: '0012345678' },
    );
    const out = html(createElement(VerificationDetailView, { detail: d, backTab: 'pending' }));
    expect(out).toContain('Business licence');
    expect(out).toContain('Verified Agency');
    expect(out).toContain('Registered name');
    expect(out).toContain('Habesha Homes PLC');
    expect(out).toContain('AA/1/001');
    expect(out).toContain('0012345678');
    expect(out).toContain('Names match');
  });

  it('says the files are gone once they have been deleted', () => {
    const out = html(createElement(VerificationDetailView, { detail: detail({ evidence: [] }, { status: 'rejected', evidence_count: 0 }), backTab: 'rejected' }));
    expect(out).toContain('deleted 90 days after the decision');
  });
});
