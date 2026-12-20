import { prisma } from '@Gezalink/database';
import {
  bucketForKey,
  normaliseLegacyMediaRef,
  type R2BucketName,
} from '../storage';
import { posterKeyForVideo } from '../storage/keys';
import { isDocsBucketConfigured, isR2Enabled, listR2Objects, removeR2Objects } from '../storage/r2';
import { logger } from '../logger';
import { reportAlert } from '../observability';

// ============================================================================
// MEDIA RECONCILIATION CRON  (§6.4 — Upload reconciliation)
// ============================================================================
//
// Schedule: daily. Reconciles object storage against the DB in two passes:
//
//  1. BROKEN MEDIA  — `ListingMedia`/verification/legal rows whose `storage_url`
//     has no backing object. These are silent data-loss (a listing shows no
//     photo, an ownership doc can't be produced in a dispute). Reported, never
//     auto-deleted — a missing file is an incident to investigate, not to hide.
//
//  2. ORPHAN OBJECTS — objects under a *public media* prefix with no referencing
//     DB row (e.g. an upload whose DB write failed after the object was stored,
//     or a deleted listing video: a row is deleted by the lister, a rejected revision
//     or a trigger, none of which can reach R2). Deleted once the OBJECT is older than
//     ORPHAN_GRACE_MS (its own LastModified), so in-flight uploads are never reaped.
//     Document prefixes are never auto-cleaned.
//
//  3. ABANDONED VIDEO SLOTS — a `pending` video row whose upload was never confirmed,
//     or a `failed` one the app did not clean up, older than ORPHAN_GRACE_MS. The row
//     is deleted, which frees the listing's video slot and turns its object (if any)
//     into an orphan for pass 2. This includes a row that waits on a pending revision
//     (video audit, pass 2): deleting it from outside used to leave the revision naming
//     a video it no longer had, so the job skipped such rows and a dead upload held a
//     revision open for ever. `_prune_stale_video_slots` (SQL) does the delete and the
//     revision's upkeep in one statement: a revision that was only about the video is
//     withdrawn, one with other reasons stops naming `video`.
//
//     A video OBJECT with no row is reaped much sooner than other media
//     (VIDEO_ORPHAN_GRACE_MS): for a video the row is written BEFORE the upload (the slot),
//     so an object with no row is never an upload in flight. That is what makes a
//     replaced video (deleted on approval) and a rejected replacement leave R2 on the next run.
//
// ---------------------------------------------------------------------------
// Invariants a change here must not break
// ---------------------------------------------------------------------------
//
// **1. Video posters count as referenced, or this job deletes them all.**
// A poster has **no `listing_media` row** by design: the gallery derives its URL
// from the video's key. A naive DB-vs-storage sweep sees every poster
// (`listings/**.jpg` whose base name matches a `videos/**` object) as an orphan
// and, after the 24h grace window, reaps it, so every listing with a video
// silently loses its thumbnail. (A poster of a video whose row is gone is an orphan like any other.) `POSTER_KEYS` below is built from the video rows
// for exactly this reason.
//
// **2. Two buckets, listed separately.** A document ref must be checked against
// the private bucket; checking the public one would report every document broken.
// `bucketForKey()` routes each ref, and the orphan pass runs *only* over the
// public bucket's media prefixes. Videos are in scope for both passes: a video
// object is referenced by its row (a `pending` one too, the row is written before
// the upload starts), so only an object with no row at all is an orphan.
//
// **3. Keys are flat, so this lists by prefix, not by folder.** `ListObjectsV2`
// is prefix- and continuation-token-based and returns whole keys, which avoids
// splitting a key into folder and name.
//
// Per-item failures are non-fatal: they're counted and the batch continues.
// The job reports counts + small samples; detailed lines go to structured logs.
// ============================================================================

const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000; // 24h — don't reap in-flight uploads

/**
 * The grace of an object under `videos/`. Its row exists before the upload starts (the slot), and `confirm` copies the upload to its
 * served key before it points the row at it, so the one window in which a `videos/` object has no row is those few seconds. Two hours
 * is far beyond them, and short enough that the object of a deleted, replaced or rejected video goes on the next daily run.
 */
const VIDEO_ORPHAN_GRACE_MS = 2 * 60 * 60 * 1000;

/**
 * Public prefixes the orphan pass is allowed to delete from.
 *
 * Deliberately narrower than `storage.ts`'s `PUBLIC_PREFIXES`: `seed/` is
 * excluded because seeded demo imagery has no DB row and would be reaped
 * wholesale. `videos/` is in: its row is written (as `pending`) BEFORE the
 * upload starts, so an in-flight upload is referenced, and a video that was
 * deleted, rejected in review or abandoned would otherwise stay in the bucket
 * for ever (nothing else deletes it).
 */
const ORPHAN_SWEEP_PREFIXES = ['listings/', 'videos/', 'submissions/photos/', 'avatars/'] as const;

export interface MediaReconcileResult {
  scannedRefs: number;
  scannedPrefixes: number;
  brokenMedia: number;
  brokenDocuments: number;
  orphansDeleted: number;
  orphansSkippedInGrace: number;
  postersProtected: number;
  staleVideoRowsDeleted: number;
  errors: number;
  brokenSample: string[]; // up to 20 paths for quick triage
  timestamp: string;
}

type RefKind = 'media' | 'ownership_doc' | 'identity_doc' | 'legal_doc';

interface StorageRef {
  path: string;
  kind: RefKind;
  id: string;
  /** False for a video that was never confirmed: its row exists before its object does, so a missing object is not "broken". */
  expectObject?: boolean;
}

/** Every key present in a bucket under the given prefixes, with its LastModified (epoch ms, 0 when unknown). */
async function listKeys(
  which: R2BucketName,
  prefixes: readonly string[],
): Promise<{ keys: Map<string, number>; errors: number }> {
  const keys = new Map<string, number>();
  let errors = 0;

  for (const prefix of prefixes) {
    let cursor: string | undefined;
    do {
      try {
        const page = await listR2Objects(prefix, cursor, 1000, which);
        // the value is the object's LastModified (epoch ms); 0 when the listing gave none, which the orphan pass reads as "too new to reap"
        for (const o of page.objects) keys.set(o.key, o.lastModified ?? 0);
        cursor = page.cursor ?? undefined;
      } catch (err) {
        errors++;
        logger.error({
          action: 'mediaReconcile.list',
          bucket: which,
          prefix,
          message: err instanceof Error ? err.message : String(err),
        });
        cursor = undefined;
      }
    } while (cursor);
  }

  return { keys, errors };
}

export async function runMediaReconcileCron(): Promise<MediaReconcileResult> {
  const now = Date.now();

  const result: MediaReconcileResult = {
    scannedRefs: 0,
    scannedPrefixes: 0,
    brokenMedia: 0,
    brokenDocuments: 0,
    orphansDeleted: 0,
    orphansSkippedInGrace: 0,
    postersProtected: 0,
    staleVideoRowsDeleted: 0,
    errors: 0,
    brokenSample: [],
    timestamp: new Date(now).toISOString(),
  };

  if (!isR2Enabled()) {
    // Nothing to reconcile against. Returning zeros rather than throwing keeps a
    // misconfigured environment from paging someone every night, and the counts
    // make it obvious the job did nothing.
    logger.warn({ action: 'mediaReconcile.skipped', reason: 'R2 is not configured' });
    return result;
  }

  // ── Pass 0: abandoned video slots ─────────────────────────────────────────
  // Rows that wait on a revision too: see the header's point 3.
  try {
    const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT public._prune_stale_video_slots(make_interval(secs => ${ORPHAN_GRACE_MS / 1000})) AS n`;
    result.staleVideoRowsDeleted = Number(rows[0]?.n ?? 0);
  } catch (err) {
    result.errors++;
    logger.error({ action: 'mediaReconcile.staleVideos', message: err instanceof Error ? err.message : String(err) });
  }

  // ── Gather every DB-referenced object key ─────────────────────────────────
  // v2: `ownership_verifications` and `legal_documents` moved to archive_v1 (S2.2), so their documents are no longer referenced
  // from `public` (the private bucket is never auto-cleaned, so nothing is deleted on their account). Identity evidence now
  // lives in `verifications.evidence_keys` (S2.3).
  const [media, verifications] = await Promise.all([
    // All media types now: both images and videos live in R2, so restricting to
    // images would mean a broken video row is never reported.
    prisma.listingMedia.findMany({
      select: { id: true, storage_url: true, media_type: true, status: true, created_at: true },
    }),
    prisma.verification.findMany({ select: { id: true, evidence_keys: true } }),
  ]);
  const identityDocs = verifications.flatMap((v) => v.evidence_keys.map((key) => ({ id: v.id, document_url: key })));

  const refs: StorageRef[] = [
    ...media.map((m) => ({
      // A legacy row may hold a full URL from the retired storage host; normalise
      // to a bare key. The
      // 97 absolute Unsplash seed URLs normalise to '' and are filtered out —
      // they reference no object we own and must not be reported broken.
      path: normaliseLegacyMediaRef(m.storage_url),
      kind: 'media' as const,
      id: m.id,
      expectObject: !(m.media_type === 'video' && m.status !== 'ready'),
    })),
    ...identityDocs.map((d) => ({ path: d.document_url, kind: 'identity_doc' as const, id: d.id })),
  ].filter((r) => !!r.path);

  result.scannedRefs = refs.length;

  /**
   * Poster keys derived from every video row — see the header's point 1.
   *
   * Built from the video rows rather than from what is in the bucket, so a poster
   * is protected by the existence of its *video row*, not by its own presence.
   */
  const posterKeys = new Set<string>();
  for (const m of media) {
    if (m.media_type === 'video') {
      const key = normaliseLegacyMediaRef(m.storage_url);
      if (key) posterKeys.add(posterKeyForVideo(key));
    }
  }

  // ── Pass 1: broken refs, checked against the right bucket ─────────────────
  const mediaRefs = refs.filter((r) => bucketForKey(r.path) === 'media');
  const docRefs = refs.filter((r) => bucketForKey(r.path) === 'docs');

  const mediaPrefixes = [...new Set(mediaRefs.map((r) => `${r.path.split('/')[0]}/`))];
  const docPrefixes = [...new Set(docRefs.map((r) => `${r.path.split('/')[0]}/`))];

  const publicListing = await listKeys('media', [
    ...new Set([...mediaPrefixes, ...ORPHAN_SWEEP_PREFIXES]),
  ]);
  result.errors += publicListing.errors;

  // Fail-closed: a bucket we could not fully list must not drive either pass.
  // Reporting "broken" or deleting "orphans" off a partial view is worse than
  // doing nothing.
  const publicUsable = publicListing.errors === 0;

  let docsListing = { keys: new Map<string, number>(), errors: 0 };
  const docsUsable = docPrefixes.length === 0 || isDocsBucketConfigured();
  if (docPrefixes.length > 0 && isDocsBucketConfigured()) {
    docsListing = await listKeys('docs', docPrefixes);
    result.errors += docsListing.errors;
  } else if (docPrefixes.length > 0) {
    // There are document rows but no private bucket configured. That is a real
    // misconfiguration — the documents are unreadable — so it is reported rather
    // than counted as "all broken", which would be true but useless.
    result.errors++;
    logger.error({
      action: 'mediaReconcile.docsBucketMissing',
      refs: docRefs.length,
      message: 'document rows exist but R2_DOCS_BUCKET is not configured',
    });
  }

  result.scannedPrefixes = mediaPrefixes.length + docPrefixes.length;

  if (publicUsable) {
    for (const ref of mediaRefs) {
      if (ref.expectObject === false) continue;
      if (!publicListing.keys.has(ref.path)) {
        result.brokenMedia++;
        if (result.brokenSample.length < 20) result.brokenSample.push(ref.path);
        logger.warn({ action: 'mediaReconcile.broken', kind: ref.kind, id: ref.id, path: ref.path });
      }
    }
  }

  if (docsUsable && docsListing.errors === 0 && docPrefixes.length > 0) {
    for (const ref of docRefs) {
      if (!docsListing.keys.has(ref.path)) {
        result.brokenDocuments++;
        if (result.brokenSample.length < 20) result.brokenSample.push(ref.path);
        logger.warn({ action: 'mediaReconcile.broken', kind: ref.kind, id: ref.id, path: ref.path });
      }
    }
  }

  // ── Pass 2: orphans, public bucket only ───────────────────────────────────
  if (publicUsable) {
    const referenced = new Set(mediaRefs.map((r) => r.path));
    const candidates = [...publicListing.keys.keys()].filter((key) =>
      ORPHAN_SWEEP_PREFIXES.some((p) => key.startsWith(p)),
    );

    const toDelete: string[] = [];
    for (const key of candidates) {
      if (referenced.has(key)) continue;

      // The poster guard. Without it, every video's thumbnail is an orphan.
      if (posterKeys.has(key)) {
        result.postersProtected++;
        continue;
      }

      // Grace window, per object: an object younger than its grace may be mid-upload (stored, its row not written yet),
      // and one whose age is unknown (0) is treated as young. Fail-safe: deleting a just-uploaded file is the worse mistake.
      const modified = publicListing.keys.get(key) ?? 0;
      const grace = key.startsWith('videos/') ? VIDEO_ORPHAN_GRACE_MS : ORPHAN_GRACE_MS;
      if (modified === 0 || now - modified < grace) {
        result.orphansSkippedInGrace++;
        continue;
      }
      toDelete.push(key);
    }

    if (result.orphansSkippedInGrace > 0) {
      logger.info({ action: 'mediaReconcile.orphansInGrace', count: result.orphansSkippedInGrace });
    }
    if (toDelete.length > 0) {
      try {
        await removeR2Objects(toDelete, 'media');
        result.orphansDeleted = toDelete.length;
        logger.info({ action: 'mediaReconcile.orphansDeleted', count: toDelete.length });
      } catch (err) {
        result.errors++;
        logger.error({
          action: 'mediaReconcile.orphanDelete',
          count: toDelete.length,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  logger.info({ action: 'mediaReconcile', ...result, brokenSample: undefined });

  // §6.3 — a storage/DB mismatch is a reconciliation incident: broken media is
  // silent data-loss and broken documents can be a legal-integrity problem.
  if (result.brokenMedia > 0 || result.brokenDocuments > 0) {
    reportAlert('Media reconciliation found broken storage references', {
      area: 'media-reconcile',
      action: 'runMediaReconcileCron',
      broken_media: result.brokenMedia,
      broken_documents: result.brokenDocuments,
      sample: result.brokenSample.join(', '),
    });
  }

  return result;
}
