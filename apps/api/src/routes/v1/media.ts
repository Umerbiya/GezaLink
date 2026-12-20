/**
 * `/v1/media/*` — direct-to-R2 upload presigning. Migration plan §4.3.
 *
 * > `POST /v1/media/video/presign` → `getSignedUrl(PutObjectCommand)` from
 * > `storage/r2.ts`. 6 mobile call sites … Preserve the current response shape so
 * > the upload code above it barely changes, and preserve the error mapping both
 * > apps already do for failed invokes.
 *
 * ---------------------------------------------------------------------------
 * It is five actions and eleven call sites, not one and six
 * ---------------------------------------------------------------------------
 * `supabase/functions/presign-video-upload` is named for what it originally did
 * and has since grown four more actions. Counted from the two apps' source, the
 * real surface is:
 *
 *   presign          sign a PUT for a pre-created video row's object_key
 *   presign_poster   sign a PUT for that video's poster (key derived server-side)
 *   confirm          HEAD the uploaded video, enforce the 50MB cap, flip to ready
 *   presign_photo    sign a PUT for a listing photo (key minted server-side)
 *   presign_avatar   sign a PUT for the caller's own avatar
 *
 * across **11** call sites (`marketplace-app/src/services/supabase/{media-upload,
 * video-upload}.ts`, `partner-app/src/services/{storage,video-upload}.ts`).
 * Shipping only the video presign would have left photo and avatar uploads with
 * no REST equivalent, which Phase 8 would discover as "the camera button does
 * nothing".
 *
 * ---------------------------------------------------------------------------
 * The response shapes are the Edge Function's, byte for byte
 * ---------------------------------------------------------------------------
 * The mobile clients read `data.upload_url` / `data.object_key` out of
 * `supabase.functions.invoke()`, which wraps the function's JSON body as `data`.
 * The Phase 3 envelope (`{ data, error }`) therefore unwraps to **exactly** the
 * same object through `packages/api-client`'s `call()` — so Phase 8 swaps the
 * transport and the destructuring above it is untouched. That is why these
 * handlers return `{ upload_url, object_key }` rather than something tidier like
 * `{ uploadUrl, key }`.
 *
 * ---------------------------------------------------------------------------
 * Why these routes use Prisma directly instead of `withUser`
 * ---------------------------------------------------------------------------
 * Every other route in this service goes through `withUser` so RLS applies. These
 * cannot: `listing_media` has RLS enabled with **no policy**, so `authenticated`
 * reads nothing at all. The Edge Function had the same constraint and solved it
 * the same way — a service-role client plus its own ownership checks:
 *
 *   > Both actions re-check that the row belongs to the caller — this function
 *   > uses the service-role key, so that check is the only thing standing
 *   > between one broker and another broker's row.
 *
 * That sentence is still true here, so the checks below are written out
 * explicitly rather than delegated, and every one of them is on the caller's id
 * from the session — never from the request body.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@Gezalink/database';
import { presignStoragePut } from '@Gezalink/api/storage';
import { confirmedVideoKey, posterKeyForVideo, VIDEO_POSTER_WINDOW_MS } from '@Gezalink/api/storage/keys';
import { judgeUploadSize } from '@Gezalink/api/storage/upload-size';
import { copyR2Object, getR2ObjectHead, getR2ObjectSize, removeR2Objects } from '@Gezalink/api/storage/r2';
import { containerOfVideoKey, sniffVideoContainer, VIDEO_SNIFF_BYTES } from '@Gezalink/api/storage/video-sniff';
import { z } from 'zod';

import { fromThrown, raiseError, UNAUTHENTICATED_ERROR } from '../../errors.ts';

/** Matches the Edge Function's cap, and `MAX_VIDEO_BYTES` in `packages/api/src/media.ts`. */
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** Presigned URLs are short-lived: long enough to upload, short enough to not be a credential. */
const PRESIGN_TTL_SECONDS = 300;

/** Photo extension from a client-supplied content type; defaults to webp. */
function photoExt(contentType?: string | null): 'webp' | 'png' | 'jpg' {
  if (!contentType) return 'webp';
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('webp')) return 'webp';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  return 'webp';
}

function contentTypeForExt(ext: 'webp' | 'png' | 'jpg'): string {
  return ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
}

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

function send(reply: FastifyReply, code: string): FastifyReply {
  const mapped = raiseError(code);
  return reply.code(mapped.status).send(mapped.body);
}

export async function registerMediaRoutes(app: FastifyInstance): Promise<void> {
  // ── POST /v1/media/photo/presign ──────────────────────────────────────────
  //
  // Photos have no pre-created `listing_media` row — they are attached afterwards
  // via the `owner_add_listing_media` RPC / broker upsert, which re-check
  // ownership. So authorization here is:
  //
  //   listing_id given → the caller must own that listing (owner or its local
  //                      broker; both are compared against the session id)
  //   listing_id absent → the caller must be an active, non-staff user, so a
  //                      staff account or a suspended user cannot write into the
  //                      `listings/` prefix at all
  //
  // (Listers legitimately upload photos before the listing row exists.)
  app.post('/media/photo/presign', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const body = z
      .object({
        listing_id: z.string().uuid().nullish(),
        content_type: z.string().max(100).nullish(),
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!body.success) return send(reply, 'invalid_input');

    const { listing_id: listingId, content_type: contentType } = body.data;

    try {
      if (listingId) {
        const listing = await prisma.listing.findFirst({
          where: { id: listingId, deleted_at: null },
          select: { owner_id: true },
        });
        if (!listing) return send(reply, 'not_found');
        if (listing.owner_id !== identity.id) {
          return send(reply, 'forbidden');
        }
      } else {
        const profile = await prisma.profile.findUnique({
          where: { id: identity.id },
          select: { role: true, status: true },
        });
        // v2: any active (non-staff) user may list, and so may upload photos before the listing row exists.
        if (profile?.role !== 'user' || profile.status !== 'active') return send(reply, 'forbidden');
      }

      const ext = photoExt(contentType);
      // Minted server-side. A presigned PUT authorises exactly the key it was
      // signed for, so accepting a client-supplied key would let the caller write
      // anywhere in the bucket.
      const key = listingId
        ? `listings/${listingId}/${crypto.randomUUID()}.${ext}`
        : `listings/${crypto.randomUUID()}.${ext}`;

      const uploadUrl = await presignStoragePut(key, contentTypeForExt(ext), PRESIGN_TTL_SECONDS);
      return ok(reply, { upload_url: uploadUrl, object_key: key });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── POST /v1/media/avatar/presign ─────────────────────────────────────────
  //
  // Any authenticated user may presign their own avatar. The key is minted from
  // the *session* id, so there is no ownership lookup to do beyond "is this
  // request authenticated" — and no way to write into another user's folder.
  app.post('/media/avatar/presign', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const body = z
      .object({ content_type: z.string().max(100).nullish() })
      .strict()
      .safeParse(req.body ?? {});
    if (!body.success) return send(reply, 'invalid_input');

    try {
      const ext = photoExt(body.data.content_type);
      const key = `avatars/${identity.id}/${crypto.randomUUID()}.${ext}`;
      const uploadUrl = await presignStoragePut(key, contentTypeForExt(ext), PRESIGN_TTL_SECONDS);
      return ok(reply, { upload_url: uploadUrl, object_key: key });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  /**
   * The three video actions share one lookup: the row must exist, must be a
   * video, and must have been created by the caller.
   *
   * `uploaded_by_id !== caller` is the whole authorization story for these
   * routes (see the file header), so it is checked before anything else touches
   * the object.
   */
  async function loadOwnVideo(
    identity: { id: string },
    mediaId: string,
  ): Promise<
    | {
        ok: true;
        media: {
          id: string;
          storage_url: string;
          status: string;
          listing_id: string;
          size_bytes: number | null;
          pending_revision_id: string | null;
          created_at: Date;
        };
      }
    | { ok: false; code: 'not_found' | 'forbidden' }
  > {
    const media = await prisma.listingMedia.findUnique({
      where: { id: mediaId },
      select: {
        id: true,
        storage_url: true,
        status: true,
        listing_id: true,
        media_type: true,
        uploaded_by_id: true,
        size_bytes: true,
        pending_revision_id: true,
        created_at: true,
      },
    });
    if (!media) return { ok: false, code: 'not_found' };
    if (media.uploaded_by_id !== identity.id || media.media_type !== 'video') {
      return { ok: false, code: 'forbidden' };
    }
    return {
      ok: true,
      media: {
        id: media.id,
        storage_url: media.storage_url,
        status: String(media.status),
        listing_id: media.listing_id,
        size_bytes: media.size_bytes,
        pending_revision_id: media.pending_revision_id,
        created_at: media.created_at,
      },
    };
  }

  const videoBody = z.object({ media_id: z.string().uuid() }).strict();

  // ── POST /v1/media/video/presign ──────────────────────────────────────────
  //
  // Authorization and the one-video-per-listing rule already happened in
  // `broker_request_video_upload` / `owner_request_video_upload` (SQL RPCs),
  // which inserted a `pending` row and handed the client its `media_id` +
  // `object_key`. This only signs the PUT for that row's key.
  app.post('/media/video/presign', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const body = videoBody.safeParse(req.body ?? {});
    if (!body.success) return send(reply, 'invalid_input');

    try {
      const found = await loadOwnVideo(identity, body.data.media_id);
      if (!found.ok) return send(reply, found.code);
      // Only a row awaiting its upload may be presigned: re-signing a `ready` row
      // would let the uploader replace a confirmed, size-checked video with
      // anything.
      if (found.media.status !== 'pending') return send(reply, 'not_pending');

      const contentType = found.media.storage_url.endsWith('.webm') ? 'video/webm' : 'video/mp4';
      const uploadUrl = await presignStoragePut(
        found.media.storage_url,
        contentType,
        PRESIGN_TTL_SECONDS,
      );
      return ok(reply, { upload_url: uploadUrl, content_type: contentType });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── POST /v1/media/video/poster/presign ───────────────────────────────────
  //
  // The poster is written after the video is confirmed, so — unlike the video
  // presign — this needs a `ready` row rather than a `pending` one. The key is derived from the video's
  // key server-side (`videos/{id}/{base}.mp4` → `listings/{id}/{base}.jpg`), which
  // is what stops a caller presigning an arbitrary object under the public
  // `listings/` prefix.
  //
  // A poster is an image shown on the listing page that no moderator reviews on its own, so it is not open for ever: it can be
  // written while the video waits for review (the moderator sees it with the video) and for `VIDEO_POSTER_WINDOW_MS` after the slot
  // was requested (the app uploads it straight after the confirm). Once the video has been released and is older than that, the
  // poster is final; otherwise a lister could swap the still of an approved video for any image at any time.
  //
  // A poster has no `listing_media` row of its own; `cron/media-reconcile.ts`
  // knows to treat these as referenced, or it would reap every one.
  app.post('/media/video/poster/presign', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const body = videoBody.safeParse(req.body ?? {});
    if (!body.success) return send(reply, 'invalid_input');

    try {
      const found = await loadOwnVideo(identity, body.data.media_id);
      if (!found.ok) return send(reply, found.code);
      if (found.media.status !== 'ready') return send(reply, 'invalid_status');
      const waiting = found.media.pending_revision_id !== null;
      if (!waiting && Date.now() - found.media.created_at.getTime() > VIDEO_POSTER_WINDOW_MS) return send(reply, 'invalid_status');

      const posterKey = posterKeyForVideo(found.media.storage_url);
      const uploadUrl = await presignStoragePut(posterKey, 'image/jpeg', PRESIGN_TTL_SECONDS);
      return ok(reply, { upload_url: uploadUrl, poster_key: posterKey });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── POST /v1/media/video/confirm ──────────────────────────────────────────
  //
  // **This is the actual enforcement point for the 50MB cap and for what the file is.** A presigned single
  // PUT cannot constrain Content-Length at the signature level (a presigned POST
  // could, but the mobile upload path uses PUT), and it signs a key and a header, never the bytes. So the only way to know what
  // the client really sent is to look at the object afterwards.
  //
  // **And the URL stays valid for five minutes whatever happens in them.** If the server validated the object at the key the URL
  // was signed for, the client could PUT something else over it a second later. So the upload is COPIED (inside R2) to a new key no
  // URL was ever signed for, the COPY is validated (size, then the first bytes), and the row is pointed at it in one SQL door
  // (`_confirm_video`, which also holds the review rule: a video that finishes uploading onto a listing that is meanwhile published
  // waits for a moderator). The upload key is deleted; a later PUT to it only makes an object nothing names, and the orphan sweep
  // reaps it. A refused upload (missing, over the cap, not an MP4 or a WebM) is deleted and its row marked `failed`.
  app.post('/media/video/confirm', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const body = videoBody.safeParse(req.body ?? {});
    if (!body.success) return send(reply, 'invalid_input');

    try {
      const found = await loadOwnVideo(identity, body.data.media_id);
      if (!found.ok) return send(reply, found.code);
      const { media } = found;
      // A second confirm of a video that is already live (a retry after a dropped response) is not an error and changes nothing.
      if (media.status === 'ready') return ok(reply, { status: 'ready', awaiting_review: media.pending_revision_id !== null });
      if (media.status !== 'pending') return send(reply, 'not_pending');

      const uploadKey = media.storage_url;
      const newKey = confirmedVideoKey(uploadKey);

      /** The upload is refused: delete what was stored (the upload and its copy), fail the row (only while it still waits), say why. */
      const refuse = async (error: 'object_not_found' | 'file_too_large' | 'unsupported_format' | 'invalid_status') => {
        await removeR2Objects([uploadKey, newKey], 'media').catch(() => {});
        await prisma.listingMedia.updateMany({
          where: { id: media.id, status: 'pending', storage_url: uploadKey },
          data: { status: 'failed' },
        });
        // 422 with `status: 'failed'` alongside the code — both apps read the status to decide whether to offer a retry.
        return reply.code(error === 'invalid_status' ? 409 : 422).send({ data: null, error, message: error, status: 'failed' });
      };

      // 1. what was uploaded: there, and not already beyond what could ever be accepted (so a huge object is never copied)
      const uploaded = await getR2ObjectSize(uploadKey, 'media');
      if (uploaded === null) return refuse('object_not_found');
      if (judgeUploadSize(uploaded, MAX_VIDEO_BYTES, media.size_bytes) === 'file_too_large') return refuse('file_too_large');

      // 2. freeze it: a copy nobody holds an upload URL for. Everything below judges the COPY.
      if (!(await copyR2Object(uploadKey, newKey, 'media'))) return refuse('object_not_found');

      // 3. judge the copy: Over the cap, empty, or not the size the client declared when it asked for the slot (R2.3): the row holds the declared size.
      const size = await getR2ObjectSize(newKey, 'media');
      if (size === null) return refuse('object_not_found');
      if (judgeUploadSize(size, MAX_VIDEO_BYTES, media.size_bytes) === 'file_too_large') return refuse('file_too_large');

      // What was stored must really be an MP4 or a WebM, and the one its key (and so its Content-Type) says. The app's own check proves nothing to the server.
      const head = await getR2ObjectHead(newKey, VIDEO_SNIFF_BYTES, 'media');
      const container = head ? sniffVideoContainer(head) : null;
      if (container === null || container !== containerOfVideoKey(newKey)) return refuse('unsupported_format');

      // 4. the door: the row now names the copy, and is ready (or waits for a moderator, on a published listing)
      const rows = await prisma.$queryRaw<{ r: string }[]>`
        SELECT public._confirm_video(${media.id}::uuid, ${uploadKey}::text, ${newKey}::text, ${size}::bigint) AS r`;
      const outcome = rows[0]?.r ?? 'not_found';
      switch (outcome) {
        case 'ready':
        case 'held':
          await removeR2Objects([uploadKey], 'media').catch(() => {}); // the upload key; a PUT to it later makes an orphan the sweep reaps
          return ok(reply, { status: 'ready', awaiting_review: outcome === 'held' });
        case 'already_ready': // another confirm of the same row won; its copy is the one the row names
          await removeR2Objects([newKey], 'media').catch(() => {});
          return ok(reply, { status: 'ready' });
        case 'listing_closed':
          return refuse('invalid_status');
        case 'conflict':
          await removeR2Objects([newKey], 'media').catch(() => {});
          return send(reply, 'video_already_exists');
        case 'not_found': // the row was deleted while the copy ran (the lister removed it, or a moderator ended its revision)
          await removeR2Objects([uploadKey, newKey], 'media').catch(() => {});
          return send(reply, 'not_found');
        default: // 'not_pending': the row failed or changed under this request
          await removeR2Objects([newKey], 'media').catch(() => {});
          return send(reply, 'not_pending');
      }
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
