/**
 * The property reference of listings a read already holds the ids of (docs/architecture/listing-reference.md), through
 * `_listing_references`: the chat, offer, viewing and staff reads run as `authenticated`, which cannot read another person's listing.
 */

export interface ReferenceReader {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export async function loadListingReferences(db: ReferenceReader, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await db.$queryRaw<{ id: string; reference_number: string }[]>`
    SELECT id::text AS id, reference_number FROM public._listing_references(${wanted}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.reference_number]));
}

/** The rows of a read, each with the reference of its `listing_id` as `listing_reference`. */
export async function withListingReferences<T extends { listing_id: string }>(
  db: ReferenceReader,
  rows: readonly T[],
): Promise<(T & { listing_reference: string })[]> {
  const refs = await loadListingReferences(db, rows.map((r) => r.listing_id));
  return rows.map((r) => ({ ...r, listing_reference: refs.get(r.listing_id) ?? '' }));
}
