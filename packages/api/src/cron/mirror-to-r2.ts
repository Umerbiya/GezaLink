import 'server-only';
import { prisma } from '@Gezalink/database';
import { logger } from '../logger';
import { isR2Enabled } from '../storage/r2';
import { mirrorSupabaseObjectToR2 } from '../storage/mirror';

// ============================================================================
// MIRROR-TO-R2 CRON (Phase 2 dual-write tail)
// ============================================================================
//
// Schedule: every 5 minutes.
//
// Server-controlled write paths (portal admin upload, public-web guest submit)
// mirror to R2 inline via `putDualWrite` / `mirrorSupabaseObjectToR2`. But
// mobile clients (marketplace-app owner uploads, partner-app broker uploads)
// upload straight to Supabase Storage via the client SDK and attach through
// SQL RPCs — no Node code sees the write. This cron sweeps those in.
//
// Strategy: for every ListingMedia row created in the last CATCHUP_WINDOW,
// call mirrorSupabaseObjectToR2 (idempotent — HEADs R2 first, skips if present).
//
// No-op when R2 config is absent. Failures per row are counted, never fatal.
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
