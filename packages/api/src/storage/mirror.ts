/**
 * Supabase → R2 catch-up mirror. **The last piece of Supabase Storage still
 * running, and it exists only for mobile apps already on someone's phone.**
 *
 * ---------------------------------------------------------------------------
 * What Phase 4 removed from this file, and what it deliberately did not
 * ---------------------------------------------------------------------------
 * This module used to hold three functions:
 *
 *   putDualWrite()              — upload to Supabase *and* R2 in parallel
 *   deleteR2Mirror()            — delete the R2 copy alongside the Supabase one
 *   mirrorSupabaseObjectToR2()  — copy one object across
 *
 * The first two are gone. They existed because Supabase was the source of truth
 * and R2 was the mirror; Phase 4 inverts that, so every server-side write now
 * goes to R2 alone through `putStorageObject()` and every delete through
 * `deleteStorageObjects()`. A "dual write" that still wrote to Supabase would be
 * writing to a store nothing reads.
 *
 * The third survives, and the reason is the plan's own assumption #2:
 *
 *   > **Mobile release lag.** Mobile clients cannot be force-updated instantly.
 *   > The plan therefore keeps the Supabase project alive read-only for 30 days
 *   > post-cutover and ships the mobile REST swap as a forced-update release.
 *
 * Current `marketplace-app` and `partner-app` builds upload photos **direct to
 * R2** via the presign flow, so for them this is a no-op. But an install that has
 * not taken that update yet still uploads to Supabase Storage through the client
 * SDK and attaches the row through a SQL RPC — no Node code sees that write, so
 * nothing else can catch it. `cron/mirror-to-r2.ts` sweeps those rows every five
 * minutes and this is what it calls.
 *
 * **Delete this file in Phase 12**, together with the Supabase branch in
 * `media-url.ts`, once the forced update in Phase 8 has landed and the 30-day
 * window has closed. Not before: removing it early means a photo uploaded from an
 * old build is stored in Supabase, referenced by a row, and served by nothing.
 */

import { getSupabaseAdmin } from '../supabase-admin';
import { MEDIA_BUCKET } from '../storage';
import { isR2Enabled, putR2Object, r2ObjectExists } from './r2';
import { logger } from '../logger';

/**
 * Mirror a Supabase Storage object to R2 under the same key.
 *
 * Downloads bytes from Supabase (using the service-role client so it works for
 * private objects too) and PUTs them to R2. Skips objects already present in R2,
 * which is what makes the five-minute cron idempotent and safe to re-run.
 *
 * Best-effort by contract: returns a boolean and never throws, because the caller
 * is a sweep over up to 500 rows and one unreadable object must not abort the
 * batch.
 *
 * Only ever called with **public media** keys — it writes to the `'media'`
 * bucket. Private documents were never uploaded from a mobile client, and if that
 * changes they must not come through here: the destination is CDN-served.
 */
export async function mirrorSupabaseObjectToR2(key: string): Promise<boolean> {
  if (!isR2Enabled()) return false;
  if (!key) return false;

  try {
    if (await r2ObjectExists(key, 'media')) return true;
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage.from(MEDIA_BUCKET).download(key);
    if (error || !data) {
      logger.warn({ action: 'r2Mirror.download', key, message: error?.message ?? 'no data' });
      return false;
    }
    const bytes = Buffer.from(await data.arrayBuffer());
    const contentType = data.type || 'application/octet-stream';
    await putR2Object(key, bytes, contentType, 'media');
    logger.info({ action: 'r2Mirror.uploaded', key, bytes: bytes.length });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ action: 'r2Mirror.error', key, message });
    return false;
  }
}
