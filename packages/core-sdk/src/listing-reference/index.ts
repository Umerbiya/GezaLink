/**
 * The property reference customers quote, `GZ-2026-000125` (docs/architecture/listing-reference.md).
 *
 * The database makes the references (`fn_listings_assign_reference`); this only reads one that a person typed, so a search for it
 * can be an exact lookup. Pure and dependency free.
 */

// `GZ`, the year, the number, with whatever a person puts between them. An invoice number (`GZ-INV-…`) does not match.
const TYPED = /^#?\s*GZ[\s\-–_]*(\d{4})[\s\-–_]*(\d{1,12})$/i;

/** The canonical reference in `text` when the whole of it is one, else `null`. */
export function parseListingReference(text: string | null | undefined): string | null {
  const m = TYPED.exec((text ?? '').trim());
  if (!m) return null;
  const seq = m[2].replace(/^0+/, '');
  return seq ? `GZ-${m[1]}-${seq.padStart(6, '0')}` : null;
}
