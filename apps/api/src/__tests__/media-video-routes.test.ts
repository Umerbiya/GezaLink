/**
 * Video audit (dec-20): the three `/v1/media/video/*` routes: who may sign, for how long, what `confirm` checks before a video is
 * `ready`, and that a refused upload is deleted. The real routes on a real Fastify app; Prisma and R2 are stubbed so the test
 * reads what the route wrote and sent.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MEDIA = '33333333-3333-4333-8333-333333333333';
const LISTING = '44444444-4444-4444-8444-444444444444';
const MB = 1024 * 1024;

type Row = {
  id: string; storage_url: string; status: string; listing_id: string; media_type: string; uploaded_by_id: string;
  size_bytes: number | null; pending_revision_id: string | null; created_at: Date;
};
/** An in-memory bucket: key -> its bytes (`size` is what HEAD reports, which is independent of the sniffed `head`). */
type Obj = { size: number; head: Uint8Array };
const state = {
  row: null as Row | null,
  bucket: new Map<string, Obj>(),
  door: 'ready' as string,
  doorCalls: [] as Array<{ id: string; oldKey: string; newKey: string; size: number }>,
  updates: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
  removed: [] as string[][],
  copies: [] as Array<[string, string]>,
  signed: [] as Array<{ key: string; contentType: string; ttl: number }>,
  /** Runs between the copy and the validation of the copy: a client PUT over the upload key with the URL it still holds. */
  afterCopy: null as null | (() => void),
};

vi.mock('@Gezalink/database', () => ({
  prisma: {
    listingMedia: {
      findUnique: async () => state.row,
      updateMany: async (arg: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.updates.push(arg);
        return { count: 1 };
      },
    },
    listing: { findFirst: async () => null },
    profile: { findUnique: async () => null },
    // `_confirm_video`: the SQL door. Its own rules are proved against a real database in video-replacement.db.test.ts.
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      state.doorCalls.push({ id: String(values[0]), oldKey: String(values[1]), newKey: String(values[2]), size: Number(values[3]) });
      return [{ r: state.door }];
    },
  },
}));
vi.mock('@Gezalink/api/storage', () => ({
  presignStoragePut: async (key: string, contentType: string, ttl: number) => {
    state.signed.push({ key, contentType, ttl });
    return `https://r2.example.test/${key}?X-Amz-Expires=${ttl}`;
  },
}));
vi.mock('@Gezalink/api/storage/r2', () => ({
  getR2ObjectSize: async (key: string) => state.bucket.get(key)?.size ?? null,
  getR2ObjectHead: async (key: string) => state.bucket.get(key)?.head ?? null,
  copyR2Object: async (src: string, dst: string) => {
    state.copies.push([src, dst]);
    const o = state.bucket.get(src);
    if (!o) return false;
    state.bucket.set(dst, { ...o });
    state.afterCopy?.();
    return true;
  },
  removeR2Objects: async (keys: string[]) => {
    state.removed.push(keys);
    for (const k of keys) state.bucket.delete(k);
  },
}));

import { registerMediaRoutes } from '../routes/v1/media.ts';

const MP4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]);
const WEBM = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const HTML = new TextEncoder().encode('<html><script>alert(1)</script></html>');

const keyMp4 = `videos/${LISTING}/1766200000-ab12cd34.mp4`;
const keyWebm = `videos/${LISTING}/1766200000-ab12cd34.webm`;
const row = (over: Partial<Row> = {}): Row => ({
  id: MEDIA, storage_url: keyMp4, status: 'pending', listing_id: LISTING, media_type: 'video', uploaded_by_id: OWNER, size_bytes: 5 * MB,
  pending_revision_id: null, created_at: new Date(), ...over,
});
/** What a client leaves in the bucket at the key its presigned URL names. */
const upload = (key: string, head: Uint8Array = MP4, size = 5 * MB) => state.bucket.set(key, { size, head });
/** The key the confirm route serves the video from: the upload key plus a suffix. */
const servedKey = (uploadKey: string) => state.doorCalls.at(-1)?.newKey ?? uploadKey;

let app: FastifyInstance;
let caller: string | null;

beforeEach(async () => {
  Object.assign(state, { row: row(), bucket: new Map(), door: 'ready', doorCalls: [], updates: [], removed: [], copies: [], signed: [], afterCopy: null });
  upload(keyMp4);
  caller = OWNER;
  app = Fastify();
  app.decorateRequest('identity', null);
  app.addHook('onRequest', async (req: FastifyRequest) => {
    (req as unknown as { identity: { id: string } | null }).identity = caller ? { id: caller } : null;
  });
  await app.register(registerMediaRoutes);
});
afterEach(async () => {
  await app.close();
});

const post = (url: string, payload: unknown = { media_id: MEDIA }) => app.inject({ method: 'POST', url, payload: payload as object });
const body = (res: { body: string }) => JSON.parse(res.body) as Record<string, unknown>;

describe('POST /media/video/presign', () => {
  it('signs a PUT for the row\'s own key, for five minutes, with the content type the key says', async () => {
    const res = await post('/media/video/presign');
    expect(res.statusCode).toBe(200);
    expect(body(res).data).toMatchObject({ content_type: 'video/mp4' });
    expect(state.signed).toEqual([{ key: keyMp4, contentType: 'video/mp4', ttl: 300 }]);
  });

  it('a .webm key is signed as video/webm', async () => {
    state.row = row({ storage_url: keyWebm });
    await post('/media/video/presign');
    expect(state.signed[0]).toMatchObject({ key: keyWebm, contentType: 'video/webm', ttl: 300 });
  });

  it('refuses a caller with no session', async () => {
    caller = null;
    const res = await post('/media/video/presign');
    expect(res.statusCode).toBe(401);
    expect(state.signed).toHaveLength(0);
  });

  it("refuses somebody else's row, and signs nothing", async () => {
    caller = OTHER;
    const res = await post('/media/video/presign');
    expect(res.statusCode).toBe(403);
    expect(state.signed).toHaveLength(0);
  });

  it('refuses a row that is not a video (a photo row cannot be turned into a video upload)', async () => {
    state.row = row({ media_type: 'image' });
    expect((await post('/media/video/presign')).statusCode).toBe(403);
    expect(state.signed).toHaveLength(0);
  });

  it('refuses an unknown row', async () => {
    state.row = null;
    expect((await post('/media/video/presign')).statusCode).toBe(404);
  });

  it('will not re-sign a row that is already ready or failed: a confirmed video cannot be replaced through it', async () => {
    for (const status of ['ready', 'failed']) {
      state.row = row({ status });
      const res = await post('/media/video/presign');
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(body(res).error).toBe('not_pending');
    }
    expect(state.signed).toHaveLength(0);
  });

  it('rejects a body with a key in it: the key is never the caller\'s to name', async () => {
    const res = await post('/media/video/presign', { media_id: MEDIA, object_key: 'videos/other/x.mp4' });
    expect(res.statusCode).toBe(422);
    expect(body(res).error).toBe('invalid_input');
    expect(state.signed).toHaveLength(0);
  });
});

describe('POST /media/video/poster/presign', () => {
  const HOUR = 3_600_000;

  it('signs the poster key derived from the video key, as image/jpeg, for five minutes', async () => {
    state.row = row({ status: 'ready' });
    const res = await post('/media/video/poster/presign');
    expect(res.statusCode).toBe(200);
    expect(state.signed).toEqual([{ key: `listings/${LISTING}/1766200000-ab12cd34.jpg`, contentType: 'image/jpeg', ttl: 300 }]);
    expect(body(res).data).toMatchObject({ poster_key: `listings/${LISTING}/1766200000-ab12cd34.jpg` });
  });

  it("refuses somebody else's video", async () => {
    caller = OTHER;
    expect((await post('/media/video/poster/presign')).statusCode).toBe(403);
    expect(state.signed).toHaveLength(0);
  });

  it('needs a confirmed video: a slot that was never uploaded has no poster to sign', async () => {
    state.row = row({ status: 'pending' });
    const res = await post('/media/video/poster/presign');
    expect(res.statusCode).toBe(409);
    expect(state.signed).toHaveLength(0);
  });

  it('is open while the video waits for review, however old the slot is (the moderator sees the poster with the video)', async () => {
    state.row = row({ status: 'ready', pending_revision_id: '55555555-5555-4555-8555-555555555555', created_at: new Date(Date.now() - 30 * 24 * HOUR) });
    expect((await post('/media/video/poster/presign')).statusCode).toBe(200);
  });

  it('is shut once the video is live and older than the window: an approved video\'s still cannot be swapped for another image', async () => {
    state.row = row({ status: 'ready', pending_revision_id: null, created_at: new Date(Date.now() - 3 * HOUR) });
    const res = await post('/media/video/poster/presign');
    expect(res.statusCode).toBe(409);
    expect(state.signed).toHaveLength(0);
  });

  it('is open for a live video that is new (the app uploads it straight after the confirm)', async () => {
    state.row = row({ status: 'ready', pending_revision_id: null, created_at: new Date(Date.now() - 10 * 60_000) });
    expect((await post('/media/video/poster/presign')).statusCode).toBe(200);
  });
});

describe('POST /media/video/confirm', () => {
  it('a real MP4 within the cap: copied to a new key, the copy is what the row names, the upload key is deleted', async () => {
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(200);
    expect(body(res).data).toEqual({ status: 'ready', awaiting_review: false });

    const [call] = state.doorCalls;
    expect(call).toMatchObject({ id: MEDIA, oldKey: keyMp4, size: 5 * MB });
    expect(call!.newKey).toMatch(new RegExp(`^videos/${LISTING}/1766200000-ab12cd34-[0-9a-f]{8}\\.mp4$`));
    expect(call!.newKey).not.toBe(keyMp4);
    expect(state.copies).toEqual([[keyMp4, call!.newKey]]);
    expect(state.removed).toEqual([[keyMp4]]);
    expect(state.bucket.has(call!.newKey)).toBe(true);
    expect(state.bucket.has(keyMp4)).toBe(false);
  });

  it('a real WebM on a .webm key becomes ready under a .webm key', async () => {
    state.row = row({ storage_url: keyWebm });
    upload(keyWebm, WEBM);
    expect((await post('/media/video/confirm')).statusCode).toBe(200);
    expect(state.doorCalls[0]!.newKey).toMatch(/-[0-9a-f]{8}\.webm$/);
  });

  it('on a published listing the door holds it for review and the response says so', async () => {
    state.door = 'held';
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(200);
    expect(body(res).data).toEqual({ status: 'ready', awaiting_review: true });
  });

  it('THE OVERWRITE: a PUT with the old URL after the copy changes nothing that is served or validated', async () => {
    // the client still holds the presigned URL: it replaces the upload key with an HTML file right after the copy
    state.afterCopy = () => upload(keyMp4, HTML, 40);
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(200);
    const served = servedKey(keyMp4);
    // the validated object is the copy, still the MP4 that was uploaded
    expect(state.bucket.get(served)).toEqual({ size: 5 * MB, head: MP4 });
    // the row names the copy, and the upload key (where the HTML now sits) is deleted and is no longer referenced by anything
    expect(state.doorCalls[0]!.oldKey).toBe(keyMp4);
    expect(state.doorCalls[0]!.newKey).toBe(served);
    expect(state.removed.flat()).toContain(keyMp4);
  });

  it('a PUT over the upload key AFTER confirm leaves an object no row names (the orphan sweep reaps it), never the served video', async () => {
    await post('/media/video/confirm');
    const served = servedKey(keyMp4);
    upload(keyMp4, HTML, 40); // the stale URL, used again
    expect(state.bucket.get(served)).toEqual({ size: 5 * MB, head: MP4 });
    expect(state.doorCalls.every((c) => c.newKey === served)).toBe(true);
  });

  it('no presigned URL is ever signed for the served key: only a pending row can be presigned, and the row now names the copy', async () => {
    await post('/media/video/confirm');
    state.row = row({ status: 'ready', storage_url: servedKey(keyMp4) });
    const res = await post('/media/video/presign');
    expect(res.statusCode).toBe(409);
    expect(state.signed).toHaveLength(0);
  });

  it('a second confirm of a video that is already live is a no-op: nothing is copied, nothing is deleted', async () => {
    state.row = row({ status: 'ready', pending_revision_id: '55555555-5555-4555-8555-555555555555' });
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(200);
    expect(body(res).data).toEqual({ status: 'ready', awaiting_review: true });
    expect(state.copies).toHaveLength(0);
    expect(state.removed).toHaveLength(0);
    expect(state.doorCalls).toHaveLength(0);
  });

  it('two confirms racing: the loser deletes its own copy and keeps the winner\'s row', async () => {
    state.door = 'already_ready';
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(200);
    expect(state.removed).toEqual([[state.doorCalls[0]!.newKey]]); // only its own copy; the upload key is not its to delete
  });

  it('nothing was uploaded: failed, 422 object_not_found, nothing is copied', async () => {
    state.bucket.delete(keyMp4);
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({ error: 'object_not_found', status: 'failed' });
    expect(state.copies).toHaveLength(0);
    expect(state.updates).toEqual([{ where: { id: MEDIA, status: 'pending', storage_url: keyMp4 }, data: { status: 'failed' } }]);
  });

  it.each([
    ['over the 50 MB cap', 50 * MB + 1, 5 * MB],
    ['an empty file', 0, 5 * MB],
    ['not the size the lister announced when asking for the slot', 40 * MB, 5 * MB],
  ])('%s: file_too_large, nothing is copied, the upload is deleted and the row is failed', async (_name, actual, declared) => {
    upload(keyMp4, MP4, actual);
    state.row = row({ size_bytes: declared });
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({ error: 'file_too_large', status: 'failed' });
    expect(state.copies).toHaveLength(0); // a 5 GB object is never copied
    expect(state.removed.flat()).toContain(keyMp4);
    expect(state.doorCalls).toHaveLength(0);
    expect(state.updates).toEqual([{ where: { id: MEDIA, status: 'pending', storage_url: keyMp4 }, data: { status: 'failed' } }]);
  });

  it('a file whose size changes between the first look and the copy is judged on the COPY', async () => {
    state.afterCopy = () => {
      const copy = [...state.bucket.keys()].find((k) => k !== keyMp4)!;
      state.bucket.set(copy, { size: 80 * MB, head: MP4 }); // the upload key was swapped for a huge file just before the copy ran
    };
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({ error: 'file_too_large', status: 'failed' });
    expect(state.doorCalls).toHaveLength(0);
    expect(state.removed.flat().filter((k) => k !== keyMp4)).toHaveLength(1); // the copy is deleted too
  });

  it('exactly 50 MB, as announced, is allowed', async () => {
    upload(keyMp4, MP4, 50 * MB);
    state.row = row({ size_bytes: 50 * MB });
    expect((await post('/media/video/confirm')).statusCode).toBe(200);
  });

  it.each([
    ['a JPEG renamed .mp4', JPEG],
    ['HTML renamed .mp4', HTML],
    ['a WebM stored under a .mp4 key (it would be served with the wrong type)', WEBM],
    ['a file shorter than a container header', Uint8Array.from([0, 0, 0])],
  ])('%s: unsupported_format, both the upload and the copy are deleted and the row is failed', async (_name, head) => {
    upload(keyMp4, head);
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({ error: 'unsupported_format', status: 'failed' });
    const gone = state.removed.flat();
    expect(gone).toContain(keyMp4);
    expect(gone).toHaveLength(2);
    expect(state.bucket.size).toBe(0);
    expect(state.doorCalls).toHaveLength(0);
    expect(state.updates).toEqual([{ where: { id: MEDIA, status: 'pending', storage_url: keyMp4 }, data: { status: 'failed' } }]);
  });

  it('an MP4 stored under a .webm key is refused too', async () => {
    state.row = row({ storage_url: keyWebm });
    upload(keyWebm, MP4);
    expect(body(await post('/media/video/confirm')).error).toBe('unsupported_format');
  });

  it('the listing closed while the file uploaded: refused, deleted, failed (409 invalid_status)', async () => {
    state.door = 'listing_closed';
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(409);
    expect(body(res)).toMatchObject({ error: 'invalid_status', status: 'failed' });
    expect(state.bucket.size).toBe(0);
  });

  it('the row was deleted while the copy ran (a lister removed it, a revision ended): the copy is deleted, 404', async () => {
    state.door = 'not_found';
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(404);
    expect(state.bucket.size).toBe(0);
  });

  it('a second video already waits on the revision: 409 video_already_exists, only the copy is deleted (the slot is still pending)', async () => {
    state.door = 'conflict';
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(409);
    expect(body(res).error).toBe('video_already_exists');
    expect(state.bucket.has(keyMp4)).toBe(true);
  });

  it("will not confirm, copy, delete or mark somebody else's upload", async () => {
    caller = OTHER;
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(403);
    expect(state.updates).toHaveLength(0);
    expect(state.removed).toHaveLength(0);
    expect(state.copies).toHaveLength(0);
  });

  it('a failed row cannot be confirmed (it would resurrect an upload that was refused)', async () => {
    state.row = row({ status: 'failed' });
    const res = await post('/media/video/confirm');
    expect(res.statusCode).toBe(409);
    expect(body(res).error).toBe('not_pending');
    expect(state.copies).toHaveLength(0);
  });

  it('refuses a caller with no session', async () => {
    caller = null;
    expect((await post('/media/video/confirm')).statusCode).toBe(401);
    expect(state.updates).toHaveLength(0);
    expect(state.copies).toHaveLength(0);
  });
});
