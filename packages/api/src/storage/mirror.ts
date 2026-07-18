import 'server-only';

import { getSupabaseAdmin } from '../supabase-admin';
import { MEDIA_BUCKET } from '../storage';
import { isR2Enabled, putR2Object, r2ObjectExists, removeR2Objects } from './r2';
import { logger } from '../logger';

// ============================================================================
// Supabase → R2 dual-write mirror.
// ============================================================================
//
// During Phase 2 the app writes to Supabase Storage as before, and this helper
// mirrors the same object to R2 so reads can be flipped later without a bulk
// backfill. Missing R2 config is a no-op — safe to call from any write path.
//
// Every function is best-effort: if the R2 side fails we log + continue, since
// Supabase remains the source of truth until Phase 4. The reconcile cron
// (`packages/api/src/cron/mirror-to-r2.ts`) sweeps in stragglers.
// ============================================================================

/**
 * Mirror a Supabase Storage object to R2 under the same key. Downloads bytes
 * from Supabase (using the service-role client so it works for private objects
 * too) and PUTs them to R2. Skips objects already present in R2. Returns
 * whether the mirror succeeded (or was already present) — callers can ignore
 * the result for best-effort semantics.
 */
export async function mirrorSupabaseObjectToR2(key: string): Promise<boolean> {
  if (!isR2Enabled()) return false;
  if (!key) return false;

  try {
    if (await r2ObjectExists(key)) return true;
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage.from(MEDIA_BUCKET).download(key);
    if (error || !data) {
      logger.warn({ action: 'r2Mirror.download', key, message: error?.message ?? 'no data' });
      return false;
    }
    const bytes = Buffer.from(await data.arrayBuffer());
    const contentType = data.type || 'application/octet-stream';
    await putR2Object(key, bytes, contentType);
    logger.info({ action: 'r2Mirror.uploaded', key, bytes: bytes.length });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ action: 'r2Mirror.error', key, message });
    return false;
  }
}

/**
 * Dual-write PUT: given already-in-memory bytes, upload to Supabase (source of
 * truth) and R2 (mirror) in parallel. Server-side upload paths that already
 * hold the buffer should prefer this over uploading to Supabase and then
 * downloading again for the mirror.
 */
export async function putDualWrite(
  key: string,
  body: Uint8Array | Buffer,
  contentType: string,
): Promise<{ supabase: boolean; r2: boolean }> {
  const supabase = getSupabaseAdmin();
  const [supaRes, r2Res] = await Promise.allSettled([
    supabase.storage.from(MEDIA_BUCKET).upload(key, body, { contentType, upsert: false }),
    isR2Enabled() ? putR2Object(key, body, contentType) : Promise.resolve(),
  ]);

  const supaOk = supaRes.status === 'fulfilled' && !supaRes.value.error;
  if (!supaOk) {
    const message =
      supaRes.status === 'rejected'
        ? String(supaRes.reason)
        : supaRes.value.error?.message ?? 'unknown';
    throw new Error(`Supabase upload failed: ${message}`);
  }

  const r2Ok = isR2Enabled() && r2Res.status === 'fulfilled';
  if (isR2Enabled() && !r2Ok) {
    const message = r2Res.status === 'rejected' ? String(r2Res.reason) : 'unknown';
    // R2 is a mirror during dual-write — a failure is loggable but not fatal.
    logger.warn({ action: 'r2Mirror.dualWrite', key, message });
  }

  return { supabase: supaOk, r2: r2Ok };
}

/**
 * Delete matching R2 objects when their Supabase counterparts are deleted.
 * Best-effort; failures logged but not thrown.
 */
export async function deleteR2Mirror(keys: string[]): Promise<void> {
  if (!isR2Enabled() || keys.length === 0) return;
  try {
    await removeR2Objects(keys);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ action: 'r2Mirror.delete', count: keys.length, message });
  }
}
