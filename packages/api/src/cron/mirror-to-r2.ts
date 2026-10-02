import { prisma } from '@Gezalink/database';
import { logger } from '../logger';
import { isR2Enabled } from '../storage/r2';
import { mirrorSupabaseObjectToR2 } from '../storage/mirror';

// ============================================================================
// MIRROR-TO-R2 CRON — the catch-up sweep for mobile builds already in the field
// ============================================================================
//
// Schedule: every 5 minutes.
//
// Phase 4 made R2 the store: every server-side write goes there directly, and
// current mobile builds upload direct to R2 via the presign flow. So for anything
// running today's code this job finds nothing, and that is the expected steady
// state — `mirrored: 0` is success, not a silent failure.
//
// It survives for the one case nothing else covers: a `marketplace-app` or
// `partner-app` install that has **not taken the Phase 8 forced update yet**
// still uploads to Supabase Storage through the client SDK and attaches the row
// through a SQL RPC. No Node code sees that write, so without this sweep the
// photo would be stored in Supabase, referenced by a row, and served by nothing.
// The plan's assumption #2 (mobile release lag, 30-day read-only window) is why
// that case has to be handled at all.
//
// Strategy: for every ListingMedia row created in the last CATCHUP_WINDOW, call
// mirrorSupabaseObjectToR2 (idempotent — HEADs R2 first, skips if present).
//
// Retire this together with `storage/mirror.ts` in Phase 12, once the forced
// update has landed and the window has closed.
//
// No-op when R2 config is absent. Failures per row are counted, never fatal.
//
// NOTE: this job and /api/cron/contact-attempt-expiry both used advisory lock
// 2009 and both fire on the same 5-minute trigger, so one silently skipped every
// run. Fixed in Phase 3 — this one now holds 2007. See phase-3-findings §4.
// ============================================================================

const CATCHUP_WINDOW_HOURS = 24;
const MAX_ROWS_PER_RUN = 500;

export interface MirrorToR2Result {
  scanned: number;
  mirrored: number;
  alreadyPresent: number;
  failed: number;
  skipped: number;
  timestamp: string;
}

export async function runMirrorToR2Cron(): Promise<MirrorToR2Result> {
  const result: MirrorToR2Result = {
    scanned: 0,
    mirrored: 0,
    alreadyPresent: 0,
    failed: 0,
    skipped: 0,
    timestamp: new Date().toISOString(),
  };

  if (!isR2Enabled()) {
    logger.info({ action: 'mirrorToR2.disabled' });
    return result;
  }

  const since = new Date(Date.now() - CATCHUP_WINDOW_HOURS * 60 * 60 * 1000);
  const rows = await prisma.listingMedia.findMany({
    // Images only — video rows are already stored in R2 (storage_url is an R2
    // object key, not a Supabase object), so there's nothing to mirror.
    where: { created_at: { gte: since }, media_type: 'image' },
    select: { id: true, storage_url: true },
    take: MAX_ROWS_PER_RUN,
    orderBy: { created_at: 'asc' },
  });
  result.scanned = rows.length;

  for (const row of rows) {
    if (!row.storage_url || /^https?:\/\//i.test(row.storage_url)) {
      // Skip legacy full-URL rows and Unsplash seeds — nothing to mirror.
      result.skipped++;
      continue;
    }
    try {
      const ok = await mirrorSupabaseObjectToR2(row.storage_url);
      if (ok) result.mirrored++;
      else result.failed++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ action: 'mirrorToR2.row', id: row.id, key: row.storage_url, message });
      result.failed++;
    }
  }

  logger.info({ action: 'mirrorToR2', ...result });
  return result;
}
