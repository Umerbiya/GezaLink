'use server';
import { appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { isStaffRole } from '@Gezalink/core-sdk/roles';
import { getMyProfile } from './profile';
import { addisDayEnd, addisDayStart } from './modules/admin/rules';

export interface AuditLogFilters {
  action?: string;
  entity_type?: string;
  entity_id?: string;
  actor_id?: string;
  actor_role?: string;
  date_from?: string; // ISO date
  date_to?: string; // ISO date
  cursor?: string; // id of the last row from the previous page
  pageSize?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuditRow {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_id: string | null;
  old_value: unknown;
  new_value: unknown;
  ip_address: string | null;
  note: string | null;
  created_at: Date;
  p_id: string | null;
  p_full_name: string | null;
  p_role: string | null;
}

/**
 * Audit Log Explorer (pr.web-portal §1.8). Cursor-paginated, filterable by action,
 * entity type/id, actor, actor role and date range. `audit.read`: an admin sees the global log;
 * a moderator and finance see their own actions only (roles-and-permissions §3).
 *
 * `audit_logs.actor_id` is a bare uuid (no foreign key, so no Prisma relation), so the actor, and the
 * actor-role filter, are one `LEFT JOIN profiles` in the same statement: nothing is loaded into memory to
 * build an `IN` list (BUG-006). The date range is a range of Addis Ababa days (`addisDayStart` / `addisDayEnd`).
 */
export async function getAuditLogs(filters?: AuditLogFilters) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !isStaffRole(actor.role)) {
      return { data: null, nextCursor: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const pageSize = Math.min(Math.max(filters?.pageSize ?? 50, 1), 200);
    const invalid = (what: string) => ({ data: null, nextCursor: null, error: appError('VALIDATION_ERROR', `Invalid ${what}`) });

    const conds: Prisma.Sql[] = [];
    if (filters?.action && filters.action !== '__all__') conds.push(Prisma.sql`a.action = ${filters.action}`);
    if (filters?.entity_type && filters.entity_type !== '__all__') conds.push(Prisma.sql`a.entity_type = ${filters.entity_type}`);
    if (filters?.entity_id) {
      if (!UUID.test(filters.entity_id)) return invalid('entity_id');
      conds.push(Prisma.sql`a.entity_id = ${filters.entity_id}::uuid`);
    }

    // Date range on created_at, in Addis Ababa days (inclusive of both ends).
    if (filters?.date_from) {
      const from = addisDayStart(filters.date_from);
      if (!from) return invalid('date_from');
      conds.push(Prisma.sql`a.created_at >= ${from}`);
    }
    if (filters?.date_to) {
      const to = addisDayEnd(filters.date_to);
      if (!to) return invalid('date_to');
      conds.push(Prisma.sql`a.created_at <= ${to}`);
    }

    // Only an admin reads the global log; the other staff roles read their own actions.
    if (actor.role !== 'admin') conds.push(Prisma.sql`a.actor_id = ${actor.id}::uuid`);
    if (filters?.actor_id) {
      if (!UUID.test(filters.actor_id)) return invalid('actor_id');
      conds.push(Prisma.sql`a.actor_id = ${filters.actor_id}::uuid`);
    }
    if (filters?.actor_role && filters.actor_role !== '__all__') conds.push(Prisma.sql`p.role::text = ${filters.actor_role}`);

    if (filters?.cursor) {
      if (!UUID.test(filters.cursor)) return invalid('cursor');
      conds.push(Prisma.sql`(a.created_at, a.id) < (SELECT c.created_at, c.id FROM public.audit_logs c WHERE c.id = ${filters.cursor}::uuid)`);
    }

    const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const logs = await prisma.$queryRaw<AuditRow[]>`
      SELECT a.id, a.action, a.entity_type, a.entity_id, a.actor_id, a.old_value, a.new_value, a.ip_address, a.note, a.created_at,
             p.id AS p_id, p.full_name AS p_full_name, p.role::text AS p_role
        FROM public.audit_logs a
        LEFT JOIN public.profiles p ON p.id = a.actor_id
        ${where}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ${pageSize}`;

    const serializedLogs = logs.map(({ p_id, p_full_name, p_role, ...log }) => ({
      ...log,
      actor: log.actor_id ? (p_id ? { id: p_id, full_name: p_full_name, role: p_role } : undefined) : { full_name: 'System', role: 'system' },
    }));

    const nextCursor = logs.length === pageSize ? logs[logs.length - 1].id : null;

    return { data: serializedLogs, nextCursor, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return { data: null, nextCursor: null, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}
