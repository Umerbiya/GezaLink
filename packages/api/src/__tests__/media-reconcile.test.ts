/**
 * Video audit (dec-20): the daily media reconcile and listing videos. A deleted, rejected or abandoned video leaves its object
 * under `videos/`, and nothing else ever removes it; an in-flight upload must never be reaped; a poster protected only while its
 * video row exists. Prisma and R2 are stubbed, the job's own logic is real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const HOUR = 3_600_000;
const LISTING = '44444444-4444-4444-8444-444444444444';

type MediaRow = { id: string; storage_url: string; media_type: 'image' | 'video'; status: string; created_at: Date };
const state = {
  media: [] as MediaRow[],
  bucket: new Map<string, number | null>(), // key -> LastModified (epoch ms), null when the listing gave none
  removed: [] as string[],
  listFails: false,
  pruneArgs: [] as unknown[],
  staleDeleted: 0,
  pruneFails: false,
};

vi.mock('@Gezalink/database', () => ({
  prisma: {
    listingMedia: {
      findMany: async () => state.media,
    },
    verification: { findMany: async () => [] },
    // `_prune_stale_video_slots(interval)`: the SQL does the delete and the revision upkeep (proved in video-replacement.db.test.ts)
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      state.pruneArgs.push({ sql: strings.join('?'), values });
      if (state.pruneFails) throw new Error('prune failed');
      return [{ n: state.staleDeleted }];
    },
  },
}));
vi.mock('../storage/r2', async (orig) => ({
  ...(await orig<typeof import('../storage/r2')>()),
  isR2Enabled: () => true,
  isDocsBucketConfigured: () => false,
  listR2Objects: async (prefix: string) => {
    if (state.listFails) throw new Error('list failed');
    const objects = [...state.bucket].filter(([k]) => k.startsWith(prefix)).map(([key, lastModified]) => ({ key, lastModified }));
    return { keys: objects.map((o) => o.key), objects, cursor: null };
  },
  removeR2Objects: async (keys: string[]) => {
    state.removed.push(...keys);
  },
}));
vi.mock('../observability', () => ({ reportAlert: () => {} }));

import { runMediaReconcileCron } from '../cron/media-reconcile';

const now = Date.now();
const old = now - 48 * HOUR;
const fresh = now - 2 * HOUR;
const video = (n: string, over: Partial<MediaRow> = {}): MediaRow => ({
  id: `m-${n}`, storage_url: `videos/${LISTING}/${n}.mp4`, media_type: 'video', status: 'ready', created_at: new Date(old), ...over,
});
const poster = (n: string) => `listings/${LISTING}/${n}.jpg`;

beforeEach(() => {
  Object.assign(state, { media: [], bucket: new Map(), removed: [], listFails: false, pruneArgs: [], staleDeleted: 0, pruneFails: false });
});

describe('orphaned listing videos', () => {
  it('reaps a video object no row names any more (deleted by the lister, rejected in review), once it is a day old', async () => {
    state.bucket.set(`videos/${LISTING}/gone.mp4`, old);
    const r = await runMediaReconcileCron();
    expect(state.removed).toEqual([`videos/${LISTING}/gone.mp4`]);
    expect(r.orphansDeleted).toBe(1);
  });

  it('keeps a video object that a row names: ready, or still waiting for its upload to be confirmed', async () => {
    state.media = [video('a'), video('b', { status: 'pending', created_at: new Date(fresh) })];
    state.bucket.set(`videos/${LISTING}/a.mp4`, old);
    state.bucket.set(`videos/${LISTING}/b.mp4`, old);
    await runMediaReconcileCron();
    expect(state.removed).toEqual([]);
  });

  it('leaves a video object younger than two hours alone, and a photo younger than a day: a row may not be written yet', async () => {
    state.bucket.set(`videos/${LISTING}/new.mp4`, now - 1 * HOUR);
    state.bucket.set(`listings/${LISTING}/photo.webp`, fresh);
    const r = await runMediaReconcileCron();
    expect(state.removed).toEqual([]);
    expect(r.orphansSkippedInGrace).toBe(2);
  });

  it('a video object is reaped after two hours, a photo of the same age is not: a video row exists BEFORE its upload, a photo row after', async () => {
    state.bucket.set(`videos/${LISTING}/replaced.mp4`, now - 3 * HOUR);
    state.bucket.set(`listings/${LISTING}/photo.webp`, now - 3 * HOUR);
    await runMediaReconcileCron();
    expect(state.removed).toEqual([`videos/${LISTING}/replaced.mp4`]);
  });

  it('the old video of an approved replacement and the object of a rejected one leave R2 on the next run', async () => {
    // the rows are gone (deleted by the apply / reject trigger); only the objects are left
    state.bucket.set(`videos/${LISTING}/old-aaaa.mp4`, now - 30 * 24 * HOUR);
    state.bucket.set(`videos/${LISTING}/rejected-bbbb.mp4`, now - 5 * 24 * HOUR);
    state.media = [video('kept-cccc')];
    state.bucket.set(`videos/${LISTING}/kept-cccc.mp4`, now - 30 * 24 * HOUR);
    await runMediaReconcileCron();
    expect(state.removed.sort()).toEqual([`videos/${LISTING}/old-aaaa.mp4`, `videos/${LISTING}/rejected-bbbb.mp4`]);
  });

  it('an upload key that was copied and deleted by confirm, then PUT again with the old URL, is an orphan like any other', async () => {
    state.media = [video('served-dddd')];
    state.bucket.set(`videos/${LISTING}/served-dddd.mp4`, old);
    state.bucket.set(`videos/${LISTING}/served.mp4`, now - 3 * HOUR); // the stale upload key, written again after confirm
    await runMediaReconcileCron();
    expect(state.removed).toEqual([`videos/${LISTING}/served.mp4`]);
  });

  it('treats an object whose age the bucket did not give as too new to reap', async () => {
    state.bucket.set(`videos/${LISTING}/unknown.mp4`, null);
    await runMediaReconcileCron();
    expect(state.removed).toEqual([]);
  });

  it('a busy day does not hold the whole sweep back: only the young objects are spared', async () => {
    state.media = [video('busy', { created_at: new Date(fresh) })]; // a row written an hour ago (the old rule deferred everything for it)
    state.bucket.set(`videos/${LISTING}/busy.mp4`, fresh);
    state.bucket.set(`videos/${LISTING}/gone.mp4`, old);
    await runMediaReconcileCron();
    expect(state.removed).toEqual([`videos/${LISTING}/gone.mp4`]);
  });
});

describe('video posters', () => {
  it('protects the poster of a video that has a row, and does not reap it', async () => {
    state.media = [video('a')];
    state.bucket.set(`videos/${LISTING}/a.mp4`, old);
    state.bucket.set(poster('a'), old);
    const r = await runMediaReconcileCron();
    expect(state.removed).toEqual([]);
    expect(r.postersProtected).toBe(1);
  });

  it('reaps the poster of a video whose row is gone, with the video', async () => {
    state.bucket.set(`videos/${LISTING}/gone.mp4`, old);
    state.bucket.set(poster('gone'), old);
    await runMediaReconcileCron();
    expect(state.removed.sort()).toEqual([poster('gone'), `videos/${LISTING}/gone.mp4`].sort());
  });
});

describe('abandoned video slots', () => {
  it('asks the database to prune the pending and failed slots older than a day, including those that wait on a revision', async () => {
    state.staleDeleted = 2;
    const r = await runMediaReconcileCron();
    expect(r.staleVideoRowsDeleted).toBe(2);
    expect(state.pruneArgs).toHaveLength(1);
    const call = state.pruneArgs[0] as { sql: string; values: unknown[] };
    expect(call.sql).toContain('_prune_stale_video_slots');
    expect(call.values).toEqual([24 * 3600]); // the grace, in seconds
  });

  it('a failed prune is counted and does not stop the orphan sweep', async () => {
    state.pruneFails = true;
    state.bucket.set(`videos/${LISTING}/gone.mp4`, old);
    const r = await runMediaReconcileCron();
    expect(r.errors).toBe(1);
    expect(state.removed).toEqual([`videos/${LISTING}/gone.mp4`]);
  });
});

describe('broken references', () => {
  it('reports a ready video whose object is missing', async () => {
    state.media = [video('lost')];
    const r = await runMediaReconcileCron();
    expect(r.brokenMedia).toBe(1);
    expect(r.brokenSample).toEqual([`videos/${LISTING}/lost.mp4`]);
  });

  it('does not report an upload still in flight (its row exists before its object does)', async () => {
    state.media = [video('flying', { status: 'pending', created_at: new Date(fresh) }), video('dead', { status: 'failed' })];
    const r = await runMediaReconcileCron();
    expect(r.brokenMedia).toBe(0);
  });
});

describe('fail-closed', () => {
  it('deletes nothing when the bucket could not be fully listed', async () => {
    state.bucket.set(`videos/${LISTING}/gone.mp4`, old);
    state.listFails = true;
    const r = await runMediaReconcileCron();
    expect(state.removed).toEqual([]);
    expect(r.errors).toBeGreaterThan(0);
  });
});
