/**
 * Client-safe half of the legacy-record resolver (`legacy-records.ts`). Kept apart
 * because that file carries 'use server', and a server-actions file may export only
 * async functions — not this constant, guard or type.
 */

/** The legacy tables an old link can name. Anything else is refused, not queried. */
export const LEGACY_SOURCE_TABLES = ['leads', 'contact_attempts', 'property_requests'] as const;
export type LegacySourceTable = (typeof LEGACY_SOURCE_TABLES)[number];

export type LegacyRecordDestination =
  | { kind: 'redirect'; href: string }
  | { kind: 'archived'; sourceTable: LegacySourceTable; sourceId: string; note: string | null };


export function isLegacySourceTable(value: string): value is LegacySourceTable {
  return (LEGACY_SOURCE_TABLES as readonly string[]).includes(value);
}
