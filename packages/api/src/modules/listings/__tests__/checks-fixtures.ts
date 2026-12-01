/**
 * Fixtures shared by the S3.2 database tests: analysed photos, trust badges, a configuration row.
 * Everything here runs as `service_role` (call `w.asService()` first), the way a fixture is built.
 */
import { randomBytes } from 'node:crypto';

import type { World } from '../../../__tests__/module-harness';

/** A random 64-bit hash: any two are about 32 bits apart, so never a match. */
export const randomHash = (): string => randomBytes(8).toString('hex');

/** `hash` with `bits` bits flipped (a re-encode of the same photo). */
export function nearHash(hash: string, bits: number): string {
  const v = BigInt(`0x${hash}`);
  let flipped = v;
  for (let i = 0; i < bits; i++) flipped ^= 1n << BigInt(i * 7);
  return flipped.toString(16).padStart(16, '0');
}

export interface PhotoOpts {
  hash?: string;
  width?: number;
  height?: number;
  blank?: boolean;
  /** Leave the photo for the job (no hash, no size). */
  pending?: boolean;
}

/** Adds `n` photos to `listing`, analysed unless `pending`. Returns their ids. */
export async function addPhotos(w: World, listing: string, owner: string, n: number, opts: PhotoOpts | PhotoOpts[] = {}): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const o = Array.isArray(opts) ? (opts[i] ?? {}) : opts;
    const id = await w.photo(listing, owner, i);
    if (!o.pending) {
      await w.rows(
        `UPDATE listing_media SET phash = $2, width = $3, height = $4, is_blank = $5, analyzed_at = now() WHERE id = $1::uuid`,
        id, o.hash ?? randomHash(), o.width ?? 1600, o.height ?? 1200, o.blank ?? false,
      );
    }
    ids.push(id);
  }
  return ids;
}

/** A lister with a verified phone (the submit gate) and, unless `trusted: false`, an approved identity check (Verified Owner). */
export async function trustedLister(w: World, opts: { trusted?: boolean; kind?: 'identity' | 'business_license'; expiresOn?: string | null } = {}): Promise<string> {
  const id = await w.lister();
  if (opts.trusted !== false) {
    await w.rows(
      `INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1::uuid, $2::"VerificationKind", 'approved', $3::date)`,
      id, opts.kind ?? 'identity', opts.expiresOn ?? null,
    );
  }
  return id;
}

/** A draft listing ready to submit: `photos` analysed photos, the default fixture text (clean, 100 characters). */
export async function draftWithPhotos(w: World, owner: string, opts: Parameters<World['listing']>[1] & { photos?: number; photoOpts?: PhotoOpts | PhotoOpts[] } = {}): Promise<string> {
  const { photos = 3, photoOpts, ...rest } = opts;
  const id = await w.listing(owner, { ...rest, photos: 0 });
  await addPhotos(w, id, owner, photos, photoOpts ?? {});
  return id;
}

/** A new `system_configuration` version (the newest wins) with the given columns. */
export async function configVersion(w: World, cols: { spot_check_rate?: number; banned_words_en?: string[]; flagged_words_en?: string[] } = {}): Promise<void> {
  await w.rows(
    `INSERT INTO system_configuration (id, spot_check_rate, banned_words_en, flagged_words_en)
     VALUES (gen_random_uuid()::text, COALESCE($1::numeric, 0.2),
             COALESCE($2::text[], ARRAY[]::text[]), COALESCE($3::text[], ARRAY['commission']::text[]))`,
    cols.spot_check_rate ?? null, cols.banned_words_en ?? null, cols.flagged_words_en ?? null,
  );
}

export const CHECK_NAMES_SQL = ['required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'price_sanity', 'image_quality'];

/** Writes a run of six results as the lister would (through the door), returning the run id. */
export async function recordRun(w: World, listing: string, statuses: Record<string, 'pass' | 'warn' | 'fail'> = {}, trigger = 'submit'): Promise<string> {
  const run = crypto.randomUUID();
  const results = CHECK_NAMES_SQL.map((check) => ({ check, status: statuses[check] ?? 'pass', details: {} }));
  await w.rows(`SELECT public._record_listing_check_run($1::uuid, $2::uuid, $3, NULL::uuid, $4::jsonb)`, listing, run, trigger, JSON.stringify(results));
  return run;
}
