/**
 * S3.3: the three moderation views rendered to static HTML with realistic data. Not a pixel check: it proves each view renders
 * without throwing for every tab and state, and that the facts a moderator needs are in the markup (check counts, the
 * duplicate-photo comparison, the lister's history, the actions that the listing's status allows).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api', () => ({
  errorMessage: String,
  getBlockImpact: async () => ({ data: { activeListings: 0, openListings: 0 } }),
  suspendUser: async () => ({ data: {}, error: null }),
  updateListingReportStatus: async () => ({ data: {}, error: null }),
}));
vi.mock('@Gezalink/api/modules/listings/actions', () => ({
  approveListingAction: async () => ({}),
  recheckListingAction: async () => ({}),
  rejectListingAction: async () => ({}),
  removeListingAction: async () => ({}),
  reviewSpotCheckAction: async () => ({}),
}));

import type { ModerationDetail, ModerationQueue } from '@Gezalink/api/modules/listings';
import { ModerationDetailView } from './ModerationDetailView';
import { ModerationQueueView } from './ModerationQueueView';
import { ReportsQueue } from './ReportsQueue';

const counts = { pending: 2, spot_check: 1, rejected: 1, removed: 1, open_reports: 3 };
const now = Date.now();
const row = (over: Partial<ModerationQueue['rows'][number]> = {}): ModerationQueue['rows'][number] => ({
  listing_id: '10000000-0000-0000-0000-000000000001', reference_number: 'GZ-2026-000125', title: 'Bright 2-bedroom apartment, Bole', price: '45000.00', purpose: 'rent',
  property_type: 'apartment', status: 'pending_review', sub_city_name: 'Bole', city_name: 'Addis Ababa', cover_key: 'listings/x/a.webp',
  photo_count: 4, owner_id: 'o1', owner_name: 'Abebe Kebede', owner_account_type: 'individual', trust_kinds: ['phone', 'identity'],
  checks: { pass: 3, warn: 2, fail: 1 }, queued_at: new Date(now - 50 * 3_600_000).toISOString(), decided_by_name: null,
  decision_reason: null, spot_check_id: null, open_reports: 1, has_pending_revision: false, ...over,
});
const queue = (tab: ModerationQueue['tab'], rows: ModerationQueue['rows']): ModerationQueue => ({ tab, rows, total: rows.length, page: 1, page_size: 25 });
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe('ModerationQueueView', () => {
  it('shows the lister, trust badges, check counts, age and a Review link on the pending tab', () => {
    const out = html(createElement(ModerationQueueView, { queue: queue('pending', [row()]), counts, tab: 'pending' }));
    expect(out).toContain('Bright 2-bedroom apartment, Bole');
    expect(out).toContain('Abebe Kebede');
    expect(out).toContain('Phone verified');
    expect(out).toContain('Verified Owner');
    expect(out).toContain('2d 2h'); // the age
    expect(out).toContain('1 report');
    expect(out).toContain('href="/admin/moderation/listings/10000000-0000-0000-0000-000000000001"');
    expect(out).toContain('Review');
    for (const label of ['Pending', 'Spot-check', 'Rejected', 'Removed']) expect(out).toContain(label);
    expect(out).toContain('3 open'); // reports link
  });

  it('shows the decision, who took it and the reason on the decided tabs, and carries the tab to the detail link', () => {
    const rejected = html(createElement(ModerationQueueView, {
      queue: queue('rejected', [row({ status: 'rejected', decision_reason: 'poor_photos: Too dark', decided_by_name: 'Mulu Moderator' })]),
      counts, tab: 'rejected',
    }));
    expect(rejected).toContain('Poor photos: Too dark');
    expect(rejected).toContain('Mulu Moderator');
    expect(rejected).toContain('?tab=rejected');
    expect(rejected).toContain('View');
    const removed = html(createElement(ModerationQueueView, {
      queue: queue('removed', [row({ status: 'removed', decision_reason: 'Photos belong to another property' })]), counts, tab: 'removed',
    }));
    expect(removed).toContain('Photos belong to another property');
  });

  it('explains an empty tab instead of rendering a bare table, and has no pager for one page', () => {
    for (const tab of ['pending', 'spot_check', 'rejected', 'removed'] as const) {
      const out = html(createElement(ModerationQueueView, { queue: queue(tab, []), counts, tab }));
      expect(out).toMatch(/Nothing waiting|No samples|No rejected|No removed/);
      expect(out).not.toContain('Next page');
    }
  });

  it('pages when there is more than one page', () => {
    const q = { ...queue('pending', [row()]), total: 60 };
    const out = html(createElement(ModerationQueueView, { queue: q, counts, tab: 'pending' }));
    expect(out).toContain('Page 1 of 3');
    expect(out).toContain('page=2');
  });
});

const detail = (over: Partial<ModerationDetail> = {}, status = 'pending_review'): ModerationDetail => ({
  listing: {
    id: 'l1', owner_id: 'o1', status, title: 'Bright 2-bedroom apartment, Bole', description: 'Call 0911223344 now', price: '45000.00',
    property_type: 'apartment', purpose: 'rent', sub_city_id: 's', neighborhood: 'Bole Atlas', lat: null, lng: null, is_negotiable: true,
    construction_status: 'ready_to_move', agent_display_name: null, rejection_reason: null, published_at: null, ranked_at: null,
    expires_at: null, created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(), metadata: null, pending_revision: null,
  } as ModerationDetail['listing'],
  sub_city_name: 'Bole', city_name: 'Addis Ababa', review_queued_at: new Date(now - 3_600_000).toISOString(), decision: null,
  media: [
    { id: 'm1', storage_url: 'listings/l1/a.webp', is_primary: true, sort_order: 0, width: 1600, height: 1200, is_blank: false, analyzed: true, waiting: false, taken_down: false },
    { id: 'm2', storage_url: 'listings/l1/b.webp', is_primary: false, sort_order: 1, width: 640, height: 480, is_blank: false, analyzed: false, waiting: false, taken_down: false },
  ],
  checks: {
    run_id: 'r', trigger: 'submit', created_at: new Date(now).toISOString(), summary: { pass: 4, warn: 2, fail: 0 },
    results: [
      { check: 'required_fields', status: 'pass', details: {} },
      { check: 'text_policy', status: 'warn', details: { contacts: [{ kind: 'phone', text: '0911223344' }] } },
      { check: 'duplicate_photos', status: 'warn', details: { matched_media_ids: ['m1'] } },
      { check: 'duplicate_listing', status: 'pass', details: {} },
      { check: 'price_sanity', status: 'pass', details: {} },
      { check: 'image_quality', status: 'pass', details: {} },
    ],
  },
  photo_matches: [{
    media_id: 'm1', media_key: 'listings/l1/a.webp', other_media_id: 'x1', other_key: 'listings/l9/z.webp', distance: 2,
    other_listing_id: 'l9', other_title: 'The original ad', other_status: 'active', other_owner_id: 'o9', other_owner_name: 'Original Owner',
  }],
  lister: {
    profile_id: 'o1', full_name: 'Abebe Kebede', account_type: 'individual', status: 'active', member_since: new Date(now - 90 * 86_400_000).toISOString(),
    agency_name: null, trust_kinds: ['phone'], listings_total: 5, listings_live: 2, rejections: 1, removals: 2,
    last_removed_at: new Date(now - 10 * 86_400_000).toISOString(), open_reports: 1,
  },
  decisions: [{ id: 'd1', action: 'listing_rejected', actor_id: 'a', actor_name: 'Mulu Moderator', note: 'poor_photos', created_at: new Date(now).toISOString() }],
  reports: [{ id: 'r1', reasons: ['suspected_fraud'], note: 'Asks for a deposit', status: 'pending', reporter_name: null, review_note: null, created_at: new Date(now).toISOString() }],
  video: null, video_replaced: null, photo_diff: null, pending_revision: null, spot_check: null, price_history: [], metadata: null, ...over,
});
const view = (d: ModerationDetail) => html(createElement(ModerationDetailView, { detail: d, backTab: 'pending' }));

describe('ModerationDetailView', () => {
  it('a pending listing: the checks in words, the comparison, the lister history and every decision button', () => {
    const out = view(detail());
    expect(out).toContain('Contact details in the text');
    expect(out).toContain('0911223344');
    expect(out).toContain('Near-identical');
    expect(out).toContain('2 of 64 bits differ');
    expect(out).toContain('The original ad');
    expect(out).toContain('Original Owner');
    expect(out).toContain('Not analysed');
    expect(out).toContain('Rejected before');
    expect(out).toContain('Removed before');
    expect(out).toContain('Asks for a deposit');
    expect(out).toContain('Mulu Moderator');
    for (const b of ['Approve', 'Reject', 'Remove', 'Suspend user', 'Re-run checks']) expect(out).toContain(b);
  });

  it('a decided listing offers no Approve or Reject, and a removed one no Remove', () => {
    const rejected = view(detail({ decision: { code: 'poor_photos', note: 'Too dark' } }, 'rejected'));
    expect(rejected).not.toContain('>Approve<');
    expect(rejected).toContain('Rejected: poor photos');
    expect(rejected).toContain('Too dark');
    const removed = view(detail({ decision: { code: 'removed', note: 'Fraud' } }, 'removed'));
    expect(removed).toContain('Removal reason:');
    expect(removed).not.toMatch(/>\s*Remove\s*</);
  });

  it('a sampled listing offers the spot-check verdict, and a pending edit says seekers still see the old version', () => {
    const out = view(detail({
      spot_check: { id: 'sc', sampled_at: new Date(now).toISOString() },
      pending_revision: { id: 'rv', reasons: ['price', 'location'], changes: {}, created_at: new Date(now).toISOString() },
    }, 'active'));
    expect(out).toContain('Looks fine');
    expect(out).toContain('Seekers still see the version below');
    expect(out).not.toContain('>Approve<');
  });

  it('a suspended lister is marked and cannot be suspended again; a missing profile does not crash', () => {
    const out = view(detail({ lister: { ...detail().lister!, status: 'suspended' } }));
    expect(out).toContain('Suspended');
    expect(out).not.toContain('Suspend user');
    expect(view(detail({ lister: null }))).toContain('could not be loaded');
  });

  it('a revision that replaces photos shows what seekers see now beside what they will see after apply (R3.5)', () => {
    const photo = (id: string, key: string, over: Partial<ModerationDetail['media'][number]> = {}): ModerationDetail['media'][number] => ({
      id, storage_url: `listings/l1/${key}.webp`, is_primary: false, sort_order: 0, width: 1600, height: 1200, is_blank: false, analyzed: true,
      waiting: false, taken_down: false, ...over,
    });
    const oldA = photo('o1', 'old-a', { is_primary: true, taken_down: true });
    const oldB = photo('o2', 'old-b', { taken_down: true });
    const oldC = photo('o3', 'old-c');
    const newA = photo('n1', 'new-a', { waiting: true, analyzed: false });
    const newB = photo('n2', 'new-b', { waiting: true });
    const out = view(detail({
      media: [oldA, oldB, oldC, newA, newB],
      photo_diff: { live: [oldA, oldB, oldC], after: [oldC, newA, newB], added: ['n1', 'n2'], removed: ['o1', 'o2'] },
      pending_revision: { id: 'rv', reasons: ['photos'], changes: {}, created_at: new Date(now).toISOString() },
    }, 'active'));
    expect(out).toContain('Photos in this edit: 2 new, 2 taken down');
    // the left column is the old gallery (3, two of them marked for removal), the right column the new one (3, two of them new)
    const left = out.split('data-testid="photo-diff-seekers-see-now"')[1]!.split('data-testid="photo-diff-after-apply"')[0]!;
    const right = out.split('data-testid="photo-diff-after-apply"')[1]!.split('Photos (5)')[0]!; // up to the plain gallery card below
    expect(left).toContain('Seekers see now (3)');
    expect(left).toContain('listings/l1/old-a.webp');
    expect(left).not.toContain('new-a.webp');
    expect(left.match(/Taken down on apply/g)).toHaveLength(2);
    expect(right).toContain('After apply (3)');
    expect(right).toContain('new-a.webp');
    expect(right).not.toContain('old-a.webp');
    expect(right.match(/>New</g)).toHaveLength(2);
    expect(out).toContain('Waiting for review');
    // a revision with no photo change has no diff card
    expect(view(detail())).not.toContain('Photos in this edit');
  });

  it('a video that waits for review is shown to the moderator, with a note that seekers cannot see it yet (video audit)', () => {
    const video = { id: 'v1', storage_url: 'videos/l1/1766200000-ab12cd34.mp4', status: 'ready' as const, size_bytes: 12 * 1024 * 1024, waiting: true, poster_key: 'listings/l1/1766200000-ab12cd34.jpg' };
    const out = view(detail({
      video,
      pending_revision: { id: 'rv', reasons: ['video'], changes: {}, created_at: new Date(now).toISOString() },
    }, 'active'));
    const card = out.split('data-testid="moderation-video"')[1]!;
    expect(card).toContain('Waiting for review: seekers cannot see it until this edit is approved');
    expect(card).toContain('12.0 MB');
    expect(card).toMatch(/<video[^>]*controls/);
    expect(card).toMatch(/<video[^>]*preload="none"/); // nothing is downloaded until the moderator plays it
    expect(card).toContain('videos/l1/1766200000-ab12cd34.mp4');
    expect(card).toContain('poster="'); // the poster the lister uploaded, so the moderator sees what seekers will see first
    expect(card).toContain('listings/l1/1766200000-ab12cd34.jpg');
    expect(out).toContain('(video)'); // the banner names the reason
  });

  it('a live video is marked live; one on a listing in review goes live with the listing', () => {
    const video = { id: 'v1', storage_url: 'videos/l1/a.mp4', status: 'ready' as const, size_bytes: null, waiting: false, poster_key: 'listings/l1/a.jpg' };
    expect(view(detail({ video }, 'active'))).toMatch(/moderation-video[\s\S]*>Live</);
    expect(view(detail({ video }, 'pending_review'))).toContain('Goes live with the listing');
  });

  it('an upload that was never confirmed has no player', () => {
    const video = { id: 'v1', storage_url: 'videos/l1/a.mp4', status: 'pending' as const, size_bytes: 1000, waiting: true, poster_key: 'listings/l1/a.jpg' };
    const card = view(detail({ video }, 'active')).split('data-testid="moderation-video"')[1]!;
    expect(card).toContain('never completed');
    expect(card).not.toContain('<video');
  });

  it('a replacement shows the live video beside the new one, and says the live one is deleted on approval', () => {
    const live = { id: 'v0', storage_url: 'videos/l1/old.mp4', status: 'ready' as const, size_bytes: 5 * 1024 * 1024, waiting: false, poster_key: 'listings/l1/old.jpg' };
    const waiting = { id: 'v1', storage_url: 'videos/l1/new-9f3e1c07.mp4', status: 'ready' as const, size_bytes: 9 * 1024 * 1024, waiting: true, poster_key: 'listings/l1/new-9f3e1c07.jpg' };
    const out = view(detail({
      video: waiting,
      video_replaced: live,
      pending_revision: { id: 'rv', reasons: ['video'], changes: {}, created_at: new Date(now).toISOString() },
    }, 'active'));
    const card = out.split('data-testid="moderation-video"')[1]!;
    expect(card).toContain('Replacement waiting for review');
    expect(card).toContain('seekers keep the current video');
    const replaced = card.split('data-testid="moderation-video-replaced"')[1]!.split('data-testid="moderation-video-player"')[0]!;
    const fresh = card.split('data-testid="moderation-video-player"')[1]!;
    expect(replaced).toContain('videos/l1/old.mp4');
    expect(replaced).not.toContain('new-9f3e1c07');
    expect(fresh).toContain('videos/l1/new-9f3e1c07.mp4');
    expect(card).toContain('Live now (replaced on approval)');
  });

  it('a first video has no "replaced" column', () => {
    const video = { id: 'v1', storage_url: 'videos/l1/a.mp4', status: 'ready' as const, size_bytes: null, waiting: true, poster_key: 'listings/l1/a.jpg' };
    const card = view(detail({ video, video_replaced: null }, 'active')).split('data-testid="moderation-video"')[1]!;
    expect(card).not.toContain('moderation-video-replaced');
    expect(card).toContain('Waiting for review: seekers cannot see it until this edit is approved');
  });

  it('a listing without a video has no video card', () => {
    expect(view(detail())).not.toContain('moderation-video');
  });

  it('a listing with no photos, no check run and no matches still renders', () => {
    const out = view(detail({
      media: [], photo_matches: [], reports: [], decisions: [],
      checks: { run_id: null, trigger: null, created_at: null, results: [], summary: { pass: 0, warn: 0, fail: 0 } },
    }));
    expect(out).toContain('No check has been recorded');
    expect(out).toContain('No photos');
    expect(out).not.toContain('bits differ');
  });
});

describe('ReportsQueue', () => {
  const r = (status: string) => ({
    id: `r-${status}`, listingId: 'l1', listingReference: 'GZ-2026-000125', listingTitle: 'Villa', subcityName: 'CMC', reporterName: 'Anonymous', reasons: ['suspected_fraud', 'wrong_price'],
    note: 'Too cheap', status, reviewNote: status === 'dismissed' ? 'Checked, fine' : null, reviewedAt: null, createdAt: new Date(now).toISOString(),
  });
  const c = { pending: 1, reviewed: 0, action_taken: 0, dismissed: 1, all: 2 };
  it('links each report to the moderation detail and offers the other statuses', () => {
    const out = html(createElement(ReportsQueue, { reports: [r('pending')], counts: c, tab: 'pending' }));
    expect(out).toContain('/admin/moderation/listings/l1');
    expect(out).toContain('GZ-2026-000125');
    expect(out).toContain('Suspected fraud');
    expect(out).toContain('Wrong price');
    expect(out).toContain('Mark reviewed');
    expect(out).toContain('Dismiss');
    expect(out).not.toContain('Reopen');
  });
  it('a closed report can be reopened and shows its note; an empty tab says so', () => {
    const out = html(createElement(ReportsQueue, { reports: [r('dismissed')], counts: c, tab: 'dismissed' }));
    expect(out).toContain('Reopen');
    expect(out).toContain('Checked, fine');
    expect(html(createElement(ReportsQueue, { reports: [], counts: c, tab: 'pending' }))).toContain('No reports waiting');
  });
});
