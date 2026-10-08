'use server';
/**
 * Resolve a pre-rewrite CRM id to where it lives now (workflow rewrite, Phase 3.1;
 * workflow_diagnosis.md §8.2 last rows).
 *
 * Old notification deep links and bookmarks point at `/admin/leads/:id` and
 * `/admin/call-center/...`. Those routes are gone; next.config.ts redirects the
 * four shapes to `/admin/legacy/:table/:id`, and that page calls this. The id is
 * looked up in `legacy_record_map` — the permanent record of what each legacy row
 * became — and the viewer is sent to the requirement or inquiry it maps to.
 *
 * This reads `legacy_record_map` through the service-role client, which is
 * deny-all under RLS for everyone else, so the authorization is the check below:
 * a signed-in portal staff member, and nothing more. Staff get a destination, not
 * the legacy row. The destination page applies its own scope checks, so a staff
 * member outside the record's city lands on that page's "not found", never on data.
 * `get_legacy_record()` (super_admin, the raw archived snapshot) is not part of this.
 */

import { prisma } from '@Gezalink/database';
import { appError, ok, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { PORTAL_STAFF_ROLES } from './types';
import { isLegacySourceTable, type LegacyRecordDestination } from './legacy-record-contract';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Which mapped target to send the viewer to, best first. A lead maps to a customer,
 * a requirement and an inquiry; the requirement is the workspace an advisor wants,
 * the inquiry is what intake wants, and the customer 360 is the last resort.
 */
const TARGET_PREFERENCE: Array<{ table: string; relation: string; href: (id: string) => string }> = [
  { table: 'property_requirements', relation: 'requirement', href: (id) => `/admin/requirements/${id}` },
  { table: 'inquiries', relation: 'inquiry', href: (id) => `/admin/intake/inquiries/${id}` },
  { table: 'customers', relation: 'customer', href: (id) => `/admin/customers/${id}` },
];

export async function resolveLegacyRecord(
  table: string,
  id: string,
): Promise<ServerActionResult<LegacyRecordDestination>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHENTICATED') };
  if (!PORTAL_STAFF_ROLES.includes(actor.role)) return { data: null, error: appError('FORBIDDEN') };

  if (!isLegacySourceTable(table) || !UUID_RE.test(id)) {
    return { data: null, error: appError('NOT_FOUND', 'Unknown legacy record.') };
  }

  const rows = await prisma.legacyRecordMap.findMany({
    where: { source_table: table, source_id: id },
    select: { target_table: true, target_id: true, relation: true, note: true },
  });
  if (rows.length === 0) return { data: null, error: appError('NOT_FOUND', 'No record maps to this id.') };

  for (const pref of TARGET_PREFERENCE) {
    const hit = rows.find((r) => r.target_table === pref.table && r.relation === pref.relation && r.target_id);
    if (hit?.target_id) return ok({ kind: 'redirect', href: pref.href(hit.target_id) });
  }

  // Mapped only as `archived_only` (or to a timeline / follow-up row with no page of
  // its own): the data survives in the archive, but there is nowhere to send them.
  const archived = rows.find((r) => r.relation === 'archived_only');
  return ok({ kind: 'archived', sourceTable: table, sourceId: id, note: archived?.note ?? null });
}
