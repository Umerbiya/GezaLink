/**
 * The import's numbers, shared by the server and the browser (the picker says "too many photos" before a byte is sent).
 * SQL `_import_limits()` is the authority; `packages/api/src/modules/imports/rules.ts` restates them and `imports.db.test.ts` pins the three together.
 */
export const IMPORT_LIMITS = {
  maxRows: 500,
  maxPhotosPerRow: 20,
  maxPhotoBytes: 8 * 1024 * 1024,
  maxVideoBytes: 50 * 1024 * 1024,
  /** The sheet file itself (an .xlsx is a zip: this bounds the upload, not what it unpacks to). */
  maxSheetBytes: 5 * 1024 * 1024,
  maxRefChars: 100,
} as const;

/** The price, count and text bounds `_import_content_problem` holds a row to, so a sheet error can be said in the sheet's own words first. */
export const IMPORT_CONTENT_BOUNDS = {
  titleMax: 200,
  descriptionMax: 10_000,
  neighborhoodMax: 120,
  woredaMax: 120,
  agentNameMax: 120,
  priceMax: 1e13,
  areaMax: 1_000_000,
  countMax: 200,
  /** `available_from` may be at most this many days from today. */
  availableFromMaxDays: 732,
} as const;
