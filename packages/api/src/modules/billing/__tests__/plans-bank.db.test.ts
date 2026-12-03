/**
 * S4.1: plans and company bank accounts against a real database, as the real roles. Every test runs in a transaction that is
 * rolled back.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { createBankAccount, listBankAccounts, updateBankAccount, type BankAccountInput } from '../bank-accounts';
import { listPlans, updatePlan } from '../plans';

const d = describe.skipIf(!hasDatabase);

async function staff(w: World) {
  return {
    admin: await w.profile('admin'),
    finance: await w.profile('finance'),
    moderator: await w.profile('moderator'),
    user: await w.profile('user'),
    suspended: await w.profile('admin', { status: 'suspended' }),
  };
}

/** The guest: the `anon` role with no claims (a bare `SET ROLE` would keep the previous caller's `sub`). */
async function asAnon(w: World): Promise<void> {
  await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
  await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
}

async function planId(w: World, code: string): Promise<string> {
  await w.asService();
  return (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = $1`, code)).id;
}

const FULL = { listing_quota: 15, monthly_boost_credits: { premium: 2, featured: 1, refresh: 5 }, max_listing_duration_days: 90 };

d('plans', () => {
  it('are three, seeded with TBD terms (decision Q1), off, with the badge each pays for', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const plans = await listPlans(w.tx, await w.asUser(admin));
      expect(plans.map((p) => [p.code, p.badge, p.is_active, p.listing_quota, p.monthly_boost_credits, p.max_listing_duration_days, p.allowed_account_types])).toEqual([
        ['basic', null, false, null, null, null, ['individual', 'agency']],
        ['pro', 'pro_member', false, null, null, null, ['individual', 'agency']],
        ['agency', 'agency_member', false, null, null, null, ['agency']],
      ]);
    }));

  it('are read by Admin and Finance, not by a moderator or a plain user', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      for (const role of ['admin', 'finance'] as const) expect(await listPlans(w.tx, await w.asUser(who[role])), role).toHaveLength(3);
      for (const role of ['moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => listPlans(w.tx, actor)), role).toBe('forbidden');
      }
    }));

  it('are edited by Admin only (plan.manage); a suspended admin is refused', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const id = await planId(w, 'pro');
      for (const role of ['finance', 'moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => updatePlan(w.tx, actor, { id, patch: { analytics: true } })), role).toBe('forbidden');
      }
      expect(await w.refusal(async () => updatePlan(w.tx, await w.asUser(who.suspended), { id, patch: { analytics: true } }))).toBe('account_suspended');
      const updated = await updatePlan(w.tx, await w.asUser(who.admin), { id, patch: { analytics: true, priority_support: true, ...FULL } });
      expect(updated).toMatchObject({ code: 'pro', analytics: true, priority_support: true, ...FULL, badge: 'pro_member', is_active: false });
    }));

  it('merge a patch over the stored row: what is not sent is kept, and null puts a column back to TBD', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const id = await planId(w, 'agency');
      await w.asUser(admin);
      await updatePlan(w.tx, actor, { id, patch: { ...FULL, name_en: 'Agency Plus', sort_order: 40 } });
      const next = await updatePlan(w.tx, actor, { id, patch: { listing_quota: 40 } });
      expect(next).toMatchObject({ name_en: 'Agency Plus', name_am: 'ኤጀንሲ', listing_quota: 40, monthly_boost_credits: FULL.monthly_boost_credits, sort_order: 40, allowed_account_types: ['agency'] });
      expect((await updatePlan(w.tx, actor, { id, patch: { listing_quota: null } })).listing_quota).toBeNull();
    }));

  it('cannot be put on sale with a TBD quota, credits or duration, and an active plan cannot be sent back to TBD', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const id = await planId(w, 'basic');
      await w.asUser(admin);
      expect(await w.refusal(() => updatePlan(w.tx, actor, { id, patch: { is_active: true } }))).toBe('plan_incomplete');
      expect(await w.refusal(() => updatePlan(w.tx, actor, { id, patch: { is_active: true, listing_quota: 3 } }))).toBe('plan_incomplete');
      expect((await updatePlan(w.tx, actor, { id, patch: { ...FULL, is_active: true } })).is_active).toBe(true);
      expect(await w.refusal(() => updatePlan(w.tx, actor, { id, patch: { max_listing_duration_days: null } }))).toBe('plan_incomplete');
      expect((await updatePlan(w.tx, actor, { id, patch: { is_active: false, max_listing_duration_days: null } })).max_listing_duration_days).toBeNull();
    }));

  it('refuse a malformed term with a stable code', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const id = await planId(w, 'pro');
      await w.asUser(admin);
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ name_en: '' }, 'invalid_plan_name'],
        [{ name_am: 'x'.repeat(61) }, 'invalid_plan_name'],
        [{ listing_quota: -1 }, 'invalid_listing_quota'],
        [{ listing_quota: 1.5 }, 'invalid_listing_quota'],
        [{ listing_quota: 100001 }, 'invalid_listing_quota'],
        [{ monthly_boost_credits: { premium: 1, featured: 1 } }, 'invalid_boost_credits'],
        [{ monthly_boost_credits: { premium: 1, featured: 1, refresh: 1, urgent: 1 } }, 'invalid_boost_credits'],
        [{ monthly_boost_credits: { premium: -1, featured: 1, refresh: 1 } }, 'invalid_boost_credits'],
        [{ monthly_boost_credits: { premium: 1.5, featured: 1, refresh: 1 } }, 'invalid_boost_credits'],
        [{ max_listing_duration_days: 0 }, 'invalid_listing_duration'],
        [{ max_listing_duration_days: 400 }, 'invalid_listing_duration'],
        [{ allowed_account_types: [] }, 'invalid_account_types'],
        [{ allowed_account_types: ['broker'] }, 'invalid_account_types'],
        [{ sort_order: -1 }, 'invalid_sort_order'],
      ];
      for (const [patch, code] of cases) expect(await w.refusal(() => updatePlan(w.tx, actor, { id, patch: patch as never })), JSON.stringify(patch)).toBe(code);
      expect(await w.refusal(() => updatePlan(w.tx, actor, { id: crypto.randomUUID(), patch: { analytics: true } }))).toBe('plan_not_found');
      const dedup = await updatePlan(w.tx, actor, { id, patch: { allowed_account_types: ['agency', 'individual', 'agency'] } });
      expect(dedup.allowed_account_types).toEqual(['agency', 'individual']);
    }));

  it('keep their code, badge and creation date out of an editor’s reach, and the database refuses an active plan with TBD terms itself', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const id = await planId(w, 'pro');
      await w.asUser(admin);
      for (const col of ["code = 'x'", "badge = 'agency_member'", 'created_at = now()'])
        expect(await w.refusal(() => w.rows(`UPDATE plans SET ${col} WHERE id = $1::uuid`, id)), col).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`UPDATE plans SET is_active = true WHERE id = $1::uuid`, id))).toContain('plans_active_needs_terms');
      expect(await w.refusal(() => w.rows(`DELETE FROM plans WHERE id = $1::uuid`, id))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`UPDATE plans SET monthly_boost_credits = '{"premium": 1}' WHERE id = $1::uuid`, id))).toContain('plans_credits_shape');
    }));

  it('are visible to the public only while they are on sale', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const id = await planId(w, 'pro');
      await w.asUser(admin);
      await updatePlan(w.tx, actor, { id, patch: { ...FULL, is_active: true } });
      await asAnon(w);
      expect((await w.rows<{ code: string }>(`SELECT code FROM plans ORDER BY code`)).map((r) => r.code)).toEqual(['pro']);
    }));

  it('leave an audit row with the before and after of an edit, and none for a repeat of the same terms', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const id = await planId(w, 'pro');
      await w.asUser(admin);
      await updatePlan(w.tx, actor, { id, patch: { listing_quota: 12 } });
      await updatePlan(w.tx, actor, { id, patch: { listing_quota: 12 } });
      await w.asService();
      const rows = await w.rows<{ actor_id: string; old_value: { listing_quota: number | null }; new_value: { listing_quota: number }; note: string }>(
        `SELECT actor_id, old_value, new_value, note FROM audit_logs WHERE action = 'plan_changed' AND entity_id = $1::uuid`, id,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actor_id: admin, note: 'pro', old_value: { listing_quota: null }, new_value: { listing_quota: 12 } });
    }));
});

const account = (over: Partial<BankAccountInput> = {}): BankAccountInput => ({
  bank_name: 'Commercial Bank of Ethiopia', account_name: 'Gezalink PLC', account_number: '1000 1234 5678 9', kind: 'bank', ...over,
});

d('company bank accounts', () => {
  it('Admin creates, edits and retires them; the list is Admin and Finance, active first, in checkout order', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const admin = await w.asUser(who.admin);
      const a = await createBankAccount(w.tx, admin, account({ sort_order: 20 }));
      const b = await createBankAccount(w.tx, admin, account({ bank_name: 'Telebirr', kind: 'wallet', account_number: '0911223344', sort_order: 10 }));
      const c = await createBankAccount(w.tx, admin, account({ bank_name: 'Awash Bank', account_number: '0132 0044 5566', sort_order: 5 }));
      expect(a).toMatchObject({ kind: 'bank', is_active: true, sort_order: 20, account_number: '1000 1234 5678 9' });

      const retired = await updateBankAccount(w.tx, admin, { id: c.id, values: { ...account({ bank_name: 'Awash Bank', account_number: '0132 0044 5566', sort_order: 5 }), is_active: false } });
      expect(retired.is_active).toBe(false);

      const finance = await w.asUser(who.finance);
      // a database that took the archive's rows has others too: look at ours, in the order the list gives them
      const mine = new Set([a.id, b.id, c.id]);
      expect((await listBankAccounts(w.tx, finance)).filter((r) => mine.has(r.id)).map((r) => [r.bank_name, r.is_active])).toEqual([
        ['Telebirr', true], ['Commercial Bank of Ethiopia', true], ['Awash Bank', false],
      ]);
      expect(b.kind).toBe('wallet');
    }));

  it('are written by Admin only (bank_account.manage) and read by Admin and Finance only', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const seed = await createBankAccount(w.tx, await w.asUser(who.admin), account());
      for (const role of ['finance', 'moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => createBankAccount(w.tx, actor, account({ account_number: '555 555 555' }))), `create ${role}`).toBe('forbidden');
        expect(await w.refusal(() => updateBankAccount(w.tx, actor, { id: seed.id, values: account() })), `update ${role}`).toBe('forbidden');
      }
      for (const role of ['moderator', 'user'] as const) {
        const actor = await w.asUser(who[role]);
        expect(await w.refusal(() => listBankAccounts(w.tx, actor)), `list ${role}`).toBe('forbidden');
      }
      const sus = await w.asUser(who.suspended);
      expect(await w.refusal(() => createBankAccount(w.tx, sus, account({ account_number: '777 777 777' })))).toBe('account_suspended');
    }));

  it('one account number is one account, whatever the spaces, dashes and case', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const first = await createBankAccount(w.tx, actor, account({ account_number: '1000-1234-5678-9' }));
      for (const same of ['1000 1234 5678 9', '1000123456789', '1000/1234/5678/9']) {
        expect(await w.refusal(() => createBankAccount(w.tx, actor, account({ account_number: same }))), same).toBe('account_number_taken');
      }
      const other = await createBankAccount(w.tx, actor, account({ account_number: '2000 0000 1111' }));
      expect(await w.refusal(() => updateBankAccount(w.tx, actor, { id: other.id, values: account({ account_number: '1000123456789' }) }))).toBe('account_number_taken');
      // an account keeps its own number when it is edited
      expect((await updateBankAccount(w.tx, actor, { id: first.id, values: account({ account_number: '1000-1234-5678-9', account_name: 'Gezalink Real Estate PLC' }) })).account_name).toBe('Gezalink Real Estate PLC');
    }));

  it('refuses a malformed account with a stable code', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const cases: Array<[Partial<BankAccountInput>, string]> = [
        [{ bank_name: ' ' }, 'invalid_bank_name'],
        [{ bank_name: 'x'.repeat(81) }, 'invalid_bank_name'],
        [{ account_name: '' }, 'invalid_account_name'],
        [{ account_number: 'ab' }, 'invalid_account_number'],
        [{ account_number: '12 34; DROP TABLE x' }, 'invalid_account_number'],
        [{ account_number: '1'.repeat(41) }, 'invalid_account_number'],
        [{ kind: 'cash' as never }, 'invalid_account_kind'],
        [{ sort_order: -1 }, 'invalid_sort_order'],
        [{ sort_order: 1.5 }, 'invalid_sort_order'],
      ];
      for (const [over, code] of cases) expect(await w.refusal(() => createBankAccount(w.tx, actor, account(over))), JSON.stringify(over)).toBe(code);
      expect(await w.refusal(() => updateBankAccount(w.tx, actor, { id: crypto.randomUUID(), values: account() }))).toBe('account_not_found');
    }));

  it('are never deleted, and are written only by an admin in the database too; an ACTIVE one is readable by any authenticated buyer (S4.2 checkout), an INACTIVE one only by Admin and Finance', () =>
    inWorld(async (w) => {
      const who = await staff(w);
      const admin0 = await w.asUser(who.admin);
      const active = await createBankAccount(w.tx, admin0, account());
      const inactive = await createBankAccount(w.tx, admin0, account({ account_number: '2000 9999', is_active: false }));
      await w.asUser(who.admin);
      expect(await w.refusal(() => w.rows(`DELETE FROM company_bank_accounts WHERE id = $1::uuid`, active.id))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`UPDATE company_bank_accounts SET created_at = now() WHERE id = $1::uuid`, active.id))).toContain('permission denied');

      for (const role of ['moderator', 'user'] as const) {
        await w.asUser(who[role]);
        // S4.2: the active account is what a buyer reads at checkout (`company_bank_accounts_select_active`); the
        // inactive one stays staff-only (`company_bank_accounts_select`, Admin and Finance).
        expect((await w.rows<{ id: string }>(`SELECT id FROM company_bank_accounts`)).map((r) => r.id), role).toEqual([active.id]);
        expect(await w.refusal(() => w.rows(`INSERT INTO company_bank_accounts (bank_name, account_name, account_number) VALUES ('B', 'N', '123456')`)), role).toContain('row-level security');
      }
      await w.asUser(who.finance);
      const financeIds = (await w.rows<{ id: string }>(`SELECT id FROM company_bank_accounts`)).map((r) => r.id);
      expect(financeIds).toContain(active.id);
      expect(financeIds).toContain(inactive.id);
      expect(await w.refusal(() => w.rows(`INSERT INTO company_bank_accounts (bank_name, account_name, account_number) VALUES ('B', 'N', '123456')`))).toContain('row-level security');
      await asAnon(w);
      expect(await w.refusal(() => w.rows(`SELECT id FROM company_bank_accounts`))).toContain('permission denied');
    }));

  it('leave an audit row for a creation and an edit, and none for saving the same values again', () =>
    inWorld(async (w) => {
      const { admin } = await staff(w);
      const actor = await w.asUser(admin);
      const row = await createBankAccount(w.tx, actor, account());
      await updateBankAccount(w.tx, actor, { id: row.id, values: account() }); // same values
      await updateBankAccount(w.tx, actor, { id: row.id, values: account({ is_active: false }) });
      await w.asService();
      const rows = await w.rows<{ actor_id: string; old_value: { is_active: boolean } | null; new_value: { is_active: boolean }; note: string }>(
        `SELECT actor_id, old_value, new_value, note FROM audit_logs WHERE action = 'bank_account_changed' AND entity_id = $1::uuid
          ORDER BY (old_value IS NULL) DESC`, row.id, // one transaction: created_at ties, so the creation (no old value) is told by that
      );
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ actor_id: admin, old_value: null, new_value: { is_active: true }, note: 'Commercial Bank of Ethiopia' });
      expect(rows[1]).toMatchObject({ old_value: { is_active: true }, new_value: { is_active: false } });
    }));
});
