/**
 * Dec-8 M5 (BUG-006), the database half: `getAuditLogs` filters the actor's role in SQL (one LEFT JOIN, no id list), bounds the dates by
 * Addis Ababa days, and pages by (created_at, id). Commits a few rows and removes them again.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@Gezalink/database';

const state = vi.hoisted(() => ({ actor: null as null | { id: string; role: string; full_name: string; status: string } }));
vi.mock('../profile', () => ({ getMyProfile: vi.fn(async () => ({ data: state.actor, error: null })) }));

import { getAuditLogs } from '../audit';
import { hasDatabase } from './module-harness';

const d = describe.skipIf(!hasDatabase);

d('getAuditLogs (database)', () => {
  const tag = `m5_${crypto.randomUUID().slice(0, 8)}`;
  const made = { profiles: [] as string[], logs: [] as string[] };
  let admin: string;
  let moderator: string;
  let member: string;
  const entity = crypto.randomUUID();

  const log = async (actor_id: string | null, created_at: string) => {
    const row = await prisma.auditLog.create({ data: { action: tag, entity_type: 'm5_test', entity_id: entity, actor_id, created_at: new Date(created_at) } });
    made.logs.push(row.id);
    return row.id;
  };
  const as = (id: string, role: string) => { state.actor = { id, role, full_name: role, status: 'active' }; };
  const ids = async (f: Parameters<typeof getAuditLogs>[0]) => ((await getAuditLogs({ entity_id: entity, ...f })).data ?? []).map((l) => l.id);

  let a1: string, a2: string, m1: string, u1: string, sys: string;

  beforeAll(async () => {
    for (const [name, role] of [['Admin', 'admin'], ['Moderator', 'moderator'], ['Member', 'user']] as const) {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role } });
      made.profiles.push(p.id);
      if (role === 'admin') admin = p.id; else if (role === 'moderator') moderator = p.id; else member = p.id;
    }
    // 2026-12-30T22:00Z is 2026-12-31 01:00 in Addis; 2026-12-31T21:30Z is 2027-01-01 00:30 in Addis.
    a1 = await log(admin, '2026-12-30T22:00:00Z');
    a2 = await log(admin, '2026-12-31T21:30:00Z');
    m1 = await log(moderator, '2026-12-31T10:00:00Z');
    u1 = await log(member, '2026-12-31T11:00:00Z');
    sys = await log(null, '2026-12-31T12:00:00Z');
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { id: { in: made.logs } } });
    await prisma.profile.deleteMany({ where: { id: { in: made.profiles } } });
  });

  it('filters by the actor role in SQL', async () => {
    as(admin, 'admin');
    expect(new Set(await ids({ actor_role: 'moderator' }))).toEqual(new Set([m1]));
    expect(new Set(await ids({ actor_role: 'user' }))).toEqual(new Set([u1]));
    expect(new Set(await ids({ actor_role: 'admin' }))).toEqual(new Set([a1, a2]));
    expect((await ids({ actor_role: '__all__' })).length).toBe(5);
  });

  it('shows the actor, or System for a null actor', async () => {
    as(admin, 'admin');
    const rows = (await getAuditLogs({ entity_id: entity })).data ?? [];
    expect(rows.find((r) => r.id === sys)?.actor).toEqual({ full_name: 'System', role: 'system' });
    expect(rows.find((r) => r.id === m1)?.actor).toMatchObject({ id: moderator, full_name: 'Moderator', role: 'moderator' });
  });

  it('a moderator reads only their own rows, whatever the filter says', async () => {
    as(moderator, 'moderator');
    expect(await ids({})).toEqual([m1]);
    expect(await ids({ actor_id: admin })).toEqual([]);
  });

  it('bounds the dates by Addis Ababa days', async () => {
    as(admin, 'admin');
    // 2026-12-31 in Addis runs 2026-12-30T21:00Z .. 2026-12-31T20:59:59.999Z: a1 is in, a2 (21:30Z) is already 2027-01-01.
    expect(new Set(await ids({ date_from: '2026-12-31', date_to: '2026-12-31' }))).toEqual(new Set([a1, m1, u1, sys]));
    expect(new Set(await ids({ date_from: '2027-01-01', date_to: '2027-01-01' }))).toEqual(new Set([a2]));
    expect(await ids({ date_from: '2026-12-31', date_to: '2026-12-30' })).toEqual([]);
  });

  it('pages newest first without repeating or skipping a row', async () => {
    as(admin, 'admin');
    const first = await getAuditLogs({ entity_id: entity, pageSize: 2 });
    const second = await getAuditLogs({ entity_id: entity, pageSize: 2, cursor: first.nextCursor! });
    const third = await getAuditLogs({ entity_id: entity, pageSize: 2, cursor: second.nextCursor! });
    expect([...first.data!, ...second.data!, ...third.data!].map((l) => l.id)).toEqual([a2, sys, u1, m1, a1]);
    expect(third.nextCursor).toBeNull();
  });

  it('refuses a bad date or id rather than failing inside SQL', async () => {
    as(admin, 'admin');
    expect((await getAuditLogs({ date_to: '2026-02-31' })).error?.code).toBe('VALIDATION_ERROR');
    expect((await getAuditLogs({ entity_id: 'nope' })).error?.code).toBe('VALIDATION_ERROR');
  });
});
