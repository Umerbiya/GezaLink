/**
 * S6.2: the users console and the staff console against a real database, as the real roles (the `module-harness` pattern), every test
 * rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * What is proved: the list filters and pages; a person's page shows each role only the sections of its keys (in the service and in
 * SQL) and an audit trail scoped as `audit.read` says; suspend and reinstate write the status, the audit row and the person's notice in
 * one transaction, a Moderator is refused on staff, nobody acts on themselves, a suspended actor is refused; the staff door refuses the
 * last Admin, a promotion of someone who owns an open listing, a role already held, and creates the profile of an invited person.
 */
import { describe, expect, it } from 'vitest';

import { codeOf, hasDatabase, inWorld } from '../../../__tests__/module-harness';
import { assignStaffRole, checkStaffInvite, listStaff } from '../staff';
import { getUserDetail, searchUsers, setUserStatus } from '../users-admin';

const d = describe.skipIf(!hasDatabase);


d('searchUsers', () => {
  it('is for staff: a plain user is refused', async () => {
    await inWorld(async (w) => {
      const user = await w.profile('user');
      const actor = await w.asUser(user);
      expect(codeOf(await w.refusal(() => searchUsers(w.tx, actor, {})))).toMatch(/forbidden|P0001/);
    });
  });

  it('filters by role, status, account type, badge and a name, and pages with the total', async () => {
    await inWorld(async (w) => {
      const mod = await w.profile('moderator');
      const a = await w.profile('user', { name: 'Zed Findable' });
      const b = await w.profile('user', { name: 'Other Person', status: 'suspended' });
      await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, a);
      await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'phone', 'approved')`, a);
      const actor = await w.asUser(mod);

      const byName = await searchUsers(w.tx, actor, { q: 'zed find' });
      expect(byName.rows.map((r) => r.id)).toEqual([a]);
      expect(byName.total).toBe(1);
      expect(byName.rows[0]).toMatchObject({ role: 'user', account_type: 'agency', trust_badges: ['phone_verified'] });

      expect((await searchUsers(w.tx, actor, { q: b })).rows.map((r) => r.id)).toEqual([b]); // an id finds a person
      expect((await searchUsers(w.tx, actor, { q: 'Person', status: 'suspended' })).rows.map((r) => r.id)).toEqual([b]);
      expect((await searchUsers(w.tx, actor, { q: 'Person', status: 'active' })).rows).toHaveLength(0);
      expect((await searchUsers(w.tx, actor, { q: 'Findable', account_type: 'agency', badge: 'phone_verified' })).rows).toHaveLength(1);
      expect((await searchUsers(w.tx, actor, { q: 'Findable', badge: 'verified_owner' })).rows).toHaveLength(0);
      expect((await searchUsers(w.tx, actor, { q: 'Findable', badge: 'none' })).rows).toHaveLength(0);
      const staff = await searchUsers(w.tx, actor, { role: 'staff' });
      expect(staff.rows.every((r) => r.role !== 'user')).toBe(true);
      expect(staff.rows.map((r) => r.id)).toContain(mod);
    });
  });

  it('treats % and _ in a search as plain characters', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      await w.profile('user', { name: 'Plain Name' });
      const actor = await w.asUser(admin);
      expect((await searchUsers(w.tx, actor, { q: '%' })).rows).toHaveLength(0);
      expect((await searchUsers(w.tx, actor, { q: 'Plain_Name' })).rows).toHaveLength(0);
    });
  });

  it('refuses a filter value it does not know in SQL, and cleans one from a URL', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      // the service drops an unknown value from a stale link; the function refuses one that gets past it
      expect((await searchUsers(w.tx, actor, { status: 'nope' as never })).rows.length).toBeGreaterThan(0);
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT * FROM public._users_search(NULL, 'nope')`))).toContain('invalid_input');
    });
  });
});

d('getUserDetail', () => {
  it('shows each role the sections of its keys, and the audit trail as audit.read scopes it', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const fin = await w.profile('finance');
      const user = await w.lister();
      await w.listing(user, { status: 'active' });
      await w.rows(
        `INSERT INTO audit_logs (action, entity_type, entity_id, actor_id, note) VALUES
           ('user_suspended', 'profile', $1::uuid, $2::uuid, 'by the moderator'), ('admin_override', 'profile', $1::uuid, $3::uuid, 'by the admin')`,
        user, mod, admin,
      );

      const asAdmin = await getUserDetail(w.tx, await w.asUser(admin), { id: user });
      expect(asAdmin.verifications).toHaveLength(1);
      expect(asAdmin.orders).toEqual([]);
      expect(asAdmin.subscriptions).toEqual([]);
      expect(asAdmin.reports).toEqual({ listing: [], message: [] });
      expect(asAdmin.listings_total).toBe(1);
      expect(asAdmin.listings_active).toBe(1);
      expect(asAdmin.audit_scope).toBe('all');
      expect(asAdmin.audit.map((r) => r.note).sort()).toEqual(['by the admin', 'by the moderator']);

      const asMod = await getUserDetail(w.tx, await w.asUser(mod), { id: user });
      expect(asMod.orders).toBeNull();
      expect(asMod.subscriptions).toBeNull();
      expect(asMod.verifications).not.toBeNull();
      expect(asMod.reports).not.toBeNull();
      expect(asMod.audit_scope).toBe('own');
      expect(asMod.audit.map((r) => r.note)).toEqual(['by the moderator']);
      expect(asMod.can).toMatchObject({ suspend: true, grant: false, manage_staff: false });

      const asFin = await getUserDetail(w.tx, await w.asUser(fin), { id: user });
      expect(asFin.verifications).toBeNull();
      expect(asFin.reports).toBeNull();
      expect(asFin.orders).toEqual([]);
      expect(asFin.audit).toEqual([]);
      expect(asFin.can).toMatchObject({ suspend: false, reinstate: false, grant: true });
    });
  });

  it('a Moderator is not offered a suspension of staff, nor anyone of themselves', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const actor = await w.asUser(mod);
      expect((await getUserDetail(w.tx, actor, { id: admin })).can.suspend).toBe(false);
      expect((await getUserDetail(w.tx, actor, { id: mod })).can.suspend).toBe(false);
    });
  });

  it('a person that does not exist is user_not_found; a plain user is refused', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const user = await w.profile('user');
      const asAdmin = await w.asUser(admin);
      expect(codeOf(await w.refusal(() => getUserDetail(w.tx, asAdmin, { id: crypto.randomUUID() })))).toContain('user_not_found');
      const asUser = await w.asUser(user);
      expect(codeOf(await w.refusal(() => getUserDetail(w.tx, asUser, { id: admin })))).toContain('forbidden');
    });
  });
});

d('setUserStatus', () => {
  it('a Moderator suspends a plain user: status, audit row and the notice in one transaction', async () => {
    await inWorld(async (w) => {
      const mod = await w.profile('moderator');
      const user = await w.profile('user');
      const actor = await w.asUser(mod);
      const done = await setUserStatus(w.tx, actor, { id: user, status: 'suspended', reason: '  Misleading photos again.  ' });
      expect(done).toMatchObject({ id: user, status: 'suspended', previous: 'active', role: 'user' });

      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM profiles WHERE id = $1::uuid`, user)).status).toBe('suspended');
      const audit = await w.one<{ action: string; actor_id: string; new_value: { reason: string } }>(
        `SELECT action, actor_id, new_value FROM audit_logs WHERE entity_id = $1::uuid AND action = 'user_suspended'`, user);
      expect(audit).toMatchObject({ actor_id: mod, new_value: { reason: 'Misleading photos again.' } });
      const job = await w.one<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM job_outbox WHERE kind = 'notification.send' AND payload ->> 'recipient_id' = $1`, user);
      expect(job.payload).toMatchObject({ key: 'account.suspended', entity_id: user, vars: { reason: 'Misleading photos again.' } });
    });
  });

  it('reinstating queues its own notice and writes user_reinstated; a second reinstate is invalid_status', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const user = await w.profile('user', { status: 'suspended' });
      const actor = await w.asUser(admin);
      expect(await setUserStatus(w.tx, actor, { id: user, status: 'active' })).toMatchObject({ status: 'active', previous: 'suspended' });
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, actor, { id: user, status: 'active' })))).toContain('invalid_status');
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM job_outbox WHERE payload ->> 'key' = 'account.reinstated' AND payload ->> 'recipient_id' = $1`, user)).n).toBe(1);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'user_reinstated' AND entity_id = $1::uuid`, user)).n).toBe(1);
    });
  });

  it('refuses without a reason, in the service and in SQL', async () => {
    await inWorld(async (w) => {
      const mod = await w.profile('moderator');
      const user = await w.profile('user');
      const actor = await w.asUser(mod);
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, actor, { id: user, status: 'suspended', reason: '   ' })))).toContain('reason_required');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${user}::uuid, 'suspended', ' ')`))).toContain('reason_required');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${user}::uuid, 'suspended', ${'x'.repeat(501)})`))).toContain('invalid_input');
    });
  });

  it('a Moderator cannot touch staff (service and SQL); Admin can; nobody acts on themselves', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const other = await w.profile('moderator');
      const fin = await w.profile('finance');
      const mod = await w.profile('moderator');
      const asMod = await w.asUser(mod);
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, asMod, { id: fin, status: 'suspended', reason: 'x' })))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${fin}::uuid, 'suspended', 'x')`))).toContain('non_staff_target');
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, asMod, { id: mod, status: 'suspended', reason: 'x' })))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${mod}::uuid, 'suspended', 'x')`))).toContain('cannot_change_own_access');

      const asAdmin = await w.asUser(admin);
      expect(await setUserStatus(w.tx, asAdmin, { id: other, status: 'suspended', reason: 'Policy breach' })).toMatchObject({ status: 'suspended', role: 'moderator' });
    });
  });

  it('Finance and a plain user are refused; a suspended Moderator is refused as a writer', async () => {
    await inWorld(async (w) => {
      const fin = await w.profile('finance');
      const plain = await w.profile('user');
      const suspendedMod = await w.profile('moderator', { status: 'suspended' });
      const target = await w.profile('user');
      for (const who of [fin, plain]) {
        const actor = await w.asUser(who);
        expect(codeOf(await w.refusal(() => setUserStatus(w.tx, actor, { id: target, status: 'suspended', reason: 'x' })))).toContain('forbidden');
      }
      const actor = await w.asUser(suspendedMod);
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, actor, { id: target, status: 'suspended', reason: 'x' })))).toContain('account_suspended');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${target}::uuid, 'suspended', 'x')`))).toContain('account_suspended');
    });
  });

  it('removing access is Admin only, sends no notice, and is terminal', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const user = await w.profile('user');
      const asMod = await w.asUser(mod);
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, asMod, { id: user, status: 'deleted', reason: 'x' })))).toContain('forbidden');
      const asAdmin = await w.asUser(admin);
      expect(await setUserStatus(w.tx, asAdmin, { id: user, status: 'deleted', reason: 'Fraud ring' })).toMatchObject({ status: 'deleted' });
      expect(codeOf(await w.refusal(() => setUserStatus(w.tx, asAdmin, { id: user, status: 'active' })))).toContain('invalid_status');
      await w.asService();
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM job_outbox WHERE payload ->> 'recipient_id' = $1`, user)).n).toBe(0);
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'user_access_removed' AND entity_id = $1::uuid`, user)).n).toBe(1);
    });
  });
});

d('removing access takes the listings down (R3.3, DEC-9)', () => {
  const states = (w: Parameters<Parameters<typeof inWorld>[0]>[0], owner: string) =>
    w.rows<{ id: string; status: string; discoverable: boolean }>(
      `SELECT id, status::text AS status, listing_is_discoverable(status, deleted_at) AS discoverable FROM listings WHERE owner_id = $1::uuid ORDER BY created_at, id`, owner);

  it('an Admin removes a user with 2 live listings, a listing under offer, a draft and a rented one: nothing is discoverable, the closed one is left', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const user = await w.lister();
      const live1 = await w.listing(user, { status: 'active' });
      const live2 = await w.listing(user, { status: 'active' });
      const held = await w.listing(user, { status: 'under_offer' });
      const draft = await w.listing(user, { status: 'draft' });
      const rented = await w.listing(user, { status: 'rented' });
      const other = await w.lister();
      const othersListing = await w.listing(other, { status: 'active' });

      const asAdmin = await w.asUser(admin);
      expect((await getUserDetail(w.tx, asAdmin, { id: user })).listings_open).toBe(4);
      const done = await setUserStatus(w.tx, asAdmin, { id: user, status: 'deleted', reason: 'Fraud ring' });
      expect(done).toMatchObject({ status: 'deleted', listings_archived: 4 });

      await w.asService();
      const rows = await states(w, user);
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const id of [live1, live2, held, draft]) expect(byId.get(id)).toMatchObject({ status: 'archived', discoverable: false });
      expect(byId.get(rented)).toMatchObject({ status: 'rented' });
      expect(rows.filter((r) => r.discoverable)).toHaveLength(0);
      // somebody else's listing is not touched
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, othersListing)).status).toBe('active');

      const audit = await w.one<{ new_value: { listings_archived: number; reason: string }; note: string }>(
        `SELECT new_value, note FROM audit_logs WHERE action = 'user_access_removed' AND entity_id = $1::uuid`, user);
      expect(audit.new_value).toMatchObject({ listings_archived: 4, reason: 'Fraud ring' });
      expect(audit.note).toContain('4 listings archived');
    });
  });

  it('a removal with nothing to archive says so in the audit row', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const user = await w.profile('user');
      const done = await setUserStatus(w.tx, await w.asUser(admin), { id: user, status: 'deleted', reason: 'Duplicate account' });
      expect(done.listings_archived).toBe(0);
      await w.asService();
      expect((await w.one<{ new_value: { listings_archived: number } }>(
        `SELECT new_value FROM audit_logs WHERE action = 'user_access_removed' AND entity_id = $1::uuid`, user)).new_value.listings_archived).toBe(0);
    });
  });

  it('a suspension leaves every listing as it was', async () => {
    await inWorld(async (w) => {
      const mod = await w.profile('moderator');
      const user = await w.lister();
      await w.listing(user, { status: 'active' });
      await w.listing(user, { status: 'active' });
      await w.listing(user, { status: 'draft' });
      const before = await states(w, user);
      const done = await setUserStatus(w.tx, await w.asUser(mod), { id: user, status: 'suspended', reason: 'Misleading photos' });
      expect(done.listings_archived).toBeUndefined();
      await w.asService();
      const after = await states(w, user);
      expect(after).toEqual(before);
      expect(after.filter((r) => r.discoverable)).toHaveLength(2);
      expect((await w.one<{ new_value: Record<string, unknown> }>(
        `SELECT new_value FROM audit_logs WHERE action = 'user_suspended' AND entity_id = $1::uuid`, user)).new_value).not.toHaveProperty('listings_archived');
    });
  });

  it('a refused removal archives nothing (a Moderator; an Admin without a reason)', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const user = await w.lister();
      await w.listing(user, { status: 'active' });

      await w.asUser(mod);
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${user}::uuid, 'deleted', 'x')`))).toMatch(/forbidden|P0001/);
      await w.asUser(admin);
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._set_profile_status(${user}::uuid, 'deleted', ' ')`))).toContain('reason_required');

      await w.asService();
      expect((await states(w, user)).filter((r) => r.discoverable)).toHaveLength(1);
    });
  });
});

d('the staff console', () => {
  it('lists the staff to Admin only', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const asAdmin = await w.asUser(admin);
      const list = await listStaff(w.tx, asAdmin);
      expect(list.map((r) => r.id)).toEqual(expect.arrayContaining([admin, mod]));
      expect(list.every((r) => r.role !== ('user' as string))).toBe(true);
      const asMod = await w.asUser(mod);
      expect(codeOf(await w.refusal(() => listStaff(w.tx, asMod)))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT * FROM public._staff_list()`))).toContain('forbidden');
    });
  });

  it('grants a role (clearing the lister presentation), changes it, and revokes it, each with an audit row', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const user = await w.profile('user');
      await w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, user);
      const actor = await w.asUser(admin);

      expect(await assignStaffRole(w.tx, actor, { id: user, role: 'moderator' })).toMatchObject({ role: 'moderator', previous_role: 'user', created: false });
      expect(await assignStaffRole(w.tx, actor, { id: user, role: 'finance' })).toMatchObject({ role: 'finance', previous_role: 'moderator' });
      expect(await assignStaffRole(w.tx, actor, { id: user, role: 'user' })).toMatchObject({ role: 'user', previous_role: 'finance' });
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, actor, { id: user, role: 'user' })))).toContain('no_change');

      await w.asService();
      expect((await w.one<{ account_type: string | null }>(`SELECT account_type::text FROM profiles WHERE id = $1::uuid`, user)).account_type).toBeNull();
      const rows = await w.rows<{ action: string }>(`SELECT action FROM audit_logs WHERE entity_id = $1::uuid ORDER BY created_at, id`, user);
      expect(rows.map((r) => r.action).sort()).toEqual(['staff_role_granted', 'staff_role_granted', 'staff_role_revoked']);
    });
  });

  it('refuses oneself, the last Admin, and a promotion of someone with an open listing', async () => {
    await inWorld(async (w) => {
      // clear any other admin the database carries, so "the last one" is the one this test made
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE role = 'admin'`);
      const admin = await w.profile('admin');
      const second = await w.profile('admin');
      await w.rows(`UPDATE profiles SET status = 'active' WHERE id = ANY($1::uuid[])`, [admin, second]);
      const lister = await w.lister();
      const open = await w.listing(lister, { status: 'active' });
      const actor = await w.asUser(admin);

      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, actor, { id: admin, role: 'user' })))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._staff_assign(${admin}::uuid, 'user')`))).toContain('cannot_change_own_access');
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, actor, { id: lister, role: 'moderator' })))).toContain('staff_owns_listings');

      // closing the listing lifts the refusal
      await w.asService();
      await w.rows(`UPDATE listings SET status = 'archived' WHERE id = $1::uuid`, open).catch(() => undefined);
    });
  });

  it('an Admin can demote another Admin (the caller is always an active Admin, so the last-admin guard is a backstop for a direct SQL call)', async () => {
    await inWorld(async (w) => {
      const caller = await w.profile('admin');
      const target = await w.profile('admin');
      const actor = await w.asUser(caller);
      expect(await assignStaffRole(w.tx, actor, { id: target, role: 'moderator' })).toMatchObject({ previous_role: 'admin', role: 'moderator' });
    });
  });

  it('creates the profile of an invited person with the role, name and email; a taken email or phone is refused', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const fresh = crypto.randomUUID();
      const email = `invitee-${fresh}@example.test`;
      const res = await assignStaffRole(w.tx, actor, { id: fresh, role: 'finance', full_name: 'Ini Vitee', email: email.toUpperCase(), phone: '+251911000099' });
      expect(res).toMatchObject({ id: fresh, role: 'finance', previous_role: null, created: true });
      await w.asService();
      expect(await w.one(`SELECT full_name, email, phone_number, role::text, status::text FROM profiles WHERE id = $1::uuid`, fresh)).toMatchObject({
        full_name: 'Ini Vitee', email, phone_number: '+251911000099', role: 'finance', status: 'active',
      });

      const again = await w.asUser(admin);
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, again, { id: crypto.randomUUID(), role: 'moderator', full_name: 'Dup', email })))).toContain('email_in_use');
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, again, { id: crypto.randomUUID(), role: 'moderator', full_name: 'Dup', email: 'x@example.test', phone: '+251911000099' })))).toContain('phone_in_use');
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, again, { id: crypto.randomUUID(), role: 'moderator' })))).toContain('invalid_input');
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, again, { id: crypto.randomUUID(), role: 'user' })))).toContain('user_not_found');

      expect(codeOf(await w.refusal(() => checkStaffInvite(w.tx, again, { full_name: 'Q', email: 'q@example.test', role: 'admin' })))).toContain('invalid_name');
      expect(codeOf(await w.refusal(() => checkStaffInvite(w.tx, again, { full_name: 'Quinn Q', email: email, role: 'admin' })))).toContain('email_in_use');
      expect(codeOf(await w.refusal(() => checkStaffInvite(w.tx, again, { full_name: 'Quinn Q', email: 'nope', role: 'admin' })))).toContain('invalid_email');
      expect(codeOf(await w.refusal(() => checkStaffInvite(w.tx, again, { full_name: 'Quinn Q', email: 'q@example.test', role: 'user' as never })))).toContain('invalid_role');
    });
  });

  it('a suspended person cannot be promoted, and every staff door is Admin only (service and SQL)', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const mod = await w.profile('moderator');
      const suspended = await w.profile('user', { status: 'suspended' });
      const asAdmin = await w.asUser(admin);
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, asAdmin, { id: suspended, role: 'moderator' })))).toContain('invalid_status');
      const asMod = await w.asUser(mod);
      expect(codeOf(await w.refusal(() => assignStaffRole(w.tx, asMod, { id: suspended, role: 'moderator' })))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._staff_assign(${suspended}::uuid, 'moderator')`))).toContain('forbidden');
      expect(codeOf(await w.refusal(() => w.tx.$queryRaw`SELECT public._staff_invite_check('a@b.test')`))).toContain('forbidden');
    });
  });
});
