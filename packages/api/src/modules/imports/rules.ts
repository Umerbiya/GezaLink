/**
 * `imports` — pure rules and vocabulary (no database, no I/O).
 *
 * The numbers here are the SQL function `_import_limits()`'s, and `imports.db.test.ts` pins the two together. The photo and video limits are the
 * listing wizard's own (`MAX_PHOTOS`, `MAX_PHOTO_BYTES`, `MAX_VIDEO_BYTES` of `modules/listings`; `rules.test.ts` pins them), so an imported
 * listing is held to what a typed one is. They are written out here rather than imported so this file stays free of the storage code.
 */

export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_PHOTOS = 20;
export const IMPORT_MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const IMPORT_MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** What a sheet row can end as. `failed` is a row's state (invalid data, or a commit that failed); every other outcome is the plan. */
export const IMPORT_OUTCOMES = ['new', 'updated', 'unchanged', 'skipped', 'review_required', 'failed'] as const;
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

export const IMPORT_BATCH_STATUSES = ['draft', 'committing', 'committed', 'cancelled', 'rolled_back'] as const;
export type ImportBatchStatus = (typeof IMPORT_BATCH_STATUSES)[number];

export const IMPORT_ROW_STATES = ['staged', 'committed', 'failed'] as const;
export type ImportRowState = (typeof IMPORT_ROW_STATES)[number];

export const IMPORT_MEDIA_STATES = ['declared', 'uploaded', 'verified', 'rejected', 'attached', 'discarded'] as const;
export type ImportMediaState = (typeof IMPORT_MEDIA_STATES)[number];

/** Why a row needs an Admin's decision. Only `edited_since_import` can be applied; the others can only be skipped. */
export const REVIEW_REASONS = ['edited_since_import', 'listing_not_editable', 'listing_closed'] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

export function canApplyReview(reason: string | null | undefined): boolean {
  return reason === 'edited_since_import';
}

/** What the media door accepts: the content type decides the extension and the kind (the file's name never reaches a key). */
export const IMPORT_MEDIA_TYPES = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
} as const;
export type ImportMediaType = keyof typeof IMPORT_MEDIA_TYPES;

/** The staging key of a file (private bucket). Mirrors the CHECK on `import_media.staging_key`. */
export function stagingKey(batchId: string, mediaId: string, ext: string): string {
  return `imports/${batchId}/${mediaId}.${ext}`;
}

/** Where an attached file lives (public bucket). Mirrors SQL `_import_media_final_key`: derived from ids only, so a retried copy overwrites. */
export function finalKey(kind: 'image' | 'video', listingId: string, mediaId: string, ext: string): string {
  return `${kind === 'image' ? 'listings' : 'videos'}/${listingId}/${mediaId}.${ext}`;
}
