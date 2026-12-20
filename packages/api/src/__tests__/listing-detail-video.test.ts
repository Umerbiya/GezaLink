/**
 * Video audit (dec-20): what the public listing page is given about a video. Only a `ready` video that waits on no review is
 * playable (a `pending` or `failed` upload, or one a moderator has not approved, must never reach a seeker), and the poster the app
 * uploaded beside it is named so the page and the app show the same still. Prisma is stubbed; the read and its mapping are real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CDN = 'https://cdn.gezalink.test';
const LISTING = '44444444-4444-4444-8444-444444444444';

const state = { video: null as { storage_url: string; created_at: Date } | null, videoWhere: null as Record<string, unknown> | null };

vi.mock('server-only', () => ({}));
vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_BASE', CDN);
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, fn: () => unknown) => fn(), captureException: () => {} }));
vi.mock('../auth', () => ({ getServerSession: async () => ({ data: { user: null } }) }));
vi.mock('../public/listing-badges', () => ({ loadCardBadges: async () => new Map() }));
vi.mock('../public/lister-profile', () => ({ getListingLister: async () => null }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    listing: {
      findUnique: async () => ({
        id: LISTING, title: 'Bright flat', description: 'd', price: 100000, property_type: 'apartment', purpose: 'rent', is_negotiable: false,
        construction_status: null, last_renewed_at: null, status: 'active', owner_id: 'o1', deleted_at: null, closed_at: null,
        expires_at: null, lat: null, lng: null, show_map: false, activated_at: null, sub_city_id: 's1',
        sub_city: { id: 's1', name: 'Bole', city: { name: 'Addis Ababa' } }, property_metadata: null, media: [],
      }),
    },
    listingMedia: {
      findFirst: async (arg: { where: Record<string, unknown> }) => {
        state.videoWhere = arg.where;
        return state.video;
      },
    },
    $queryRaw: async () => [{ channels: [] }],
  },
}));

import { getListingDetail } from '../public/listing-detail';

beforeEach(() => {
  state.video = null;
  state.videoWhere = null;
});

describe('getListingDetail: the video', () => {
  it('asks only for a ready video that waits on no review', async () => {
    await getListingDetail(LISTING, { skipSession: true });
    expect(state.videoWhere).toEqual({ listing_id: LISTING, media_type: 'video', status: 'ready', pending_revision_id: null });
  });

  it('gives the playable URL, the poster beside it, and when it was uploaded', async () => {
    state.video = { storage_url: `videos/${LISTING}/1766200000-ab12cd34.mp4`, created_at: new Date('2026-12-01T10:00:00Z') };
    const d = await getListingDetail(LISTING, { skipSession: true });
    expect(d).toMatchObject({
      video_url: `${CDN}/videos/${LISTING}/1766200000-ab12cd34.mp4`,
      video_poster_url: `${CDN}/listings/${LISTING}/1766200000-ab12cd34.jpg`,
      video_uploaded_at: '2026-12-01T10:00:00.000Z',
    });
  });

  it('a .webm video has the same poster rule', async () => {
    state.video = { storage_url: `videos/${LISTING}/a.webm`, created_at: new Date() };
    expect((await getListingDetail(LISTING, { skipSession: true }))?.video_poster_url).toBe(`${CDN}/listings/${LISTING}/a.jpg`);
  });

  it('no video: no URL and no poster', async () => {
    const d = await getListingDetail(LISTING, { skipSession: true });
    expect(d).toMatchObject({ video_url: null, video_poster_url: null, video_uploaded_at: null });
  });
});
