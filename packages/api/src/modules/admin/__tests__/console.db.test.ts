/**
 * S6.1: the admin console's doors against a real database, as the real roles (the `module-harness` pattern), every test rolled back.
 * Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * What is proved here: a settings save carries EVERY other column of the version it copies (the class of bug S3.4 and S4.3 each had in
 * the TypeScript copy), keeps a version history with who, when, why and what changed, refuses the unknown, the unchanged and an
 * unexplained billing switch, and is Admin only in the service and in the database; a flag toggle is audited with the actor, a no-op is
 * not, a malformed audience can never be written; each dashboard section is shown to its roles only (in the service and in SQL), and its
 * counts follow the rows.
 */
import { FLAG_KEYS } from '@Gezalink/core-sdk';
import { describe, expect, it } from 'vitest';

import { codeOf, hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { REFERENCE_ALPHABET } from '../../billing/reference';
import { getAdminDashboard } from '../dashboard';
import { getFlagHistory, listFlagsAdmin, setFlag } from '../flag-admin';
import { getSettings, getSettingsHistory, saveSettings } from '../settings';

const d = describe.skipIf(!hasDatabase);

/** A valid order reference (six characters of the reference alphabet) that no other test uses. */
function reference(seed: number): string {
  let v = (seed + 91_000) * 7919;
  let out = '';
  for (let i = 0; i < 6; i++) {
    out = REFERENCE_ALPHABET[v % REFERENCE_ALPHABET.length] + out;
    v = Math.floor(v / REFERENCE_ALPHABET.length);
  }
  return out;
}

const PER_VERSION = new Set(['id', 'created_at', 'updated_at', 'created_by_id']);

async function currentRow(w: World): Promise<Record<string, unknown>> {
  const r = await w.one<{ v: Record<string, unknown> }>(`SELECT to_jsonb(s) AS v FROM system_configuration s ORDER BY s.created_at DESC, s.id DESC LIMIT 1`);
  return r.v;
}

function sameButFor(a: Record<string, unknown>, b: Record<string, unknown>, changed: string[]): void {
  for (const key of Object.keys(a)) {
    if (PER_VERSION.has(key) || changed.includes(key)) continue;
    expect(b[key], key).toEqual(a[key]);
  }
}

d('settings', () => {
  it('a save carries every other column, whatever their values', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      // a version where every kind of column holds something other than its default
      await w.rows(
        `INSERT INTO system_configuration (id, boost_cap_per_subcity, call_center_phone, company_whatsapp, company_telegram,
           call_center_working_hours, offer_counter_cap, spot_check_rate, banned_words_en, banned_words_am, flagged_words_en, flagged_words_am,
           badge_fast_reply_hours, badge_fast_reply_min_threads, vat_rate, billing_enforce, free_window_duration_days, premium_slots_per_page,
           featured_slots_per_city, offer_response_hours, reveal_daily_limit, created_at)
         VALUES ('seed-version', 7, '+251911000000', 'wa.me/1', '@t', '{"timezone":"Africa/Addis_Ababa","start":"08:00","end":"17:00","days":[1,2]}'::jsonb,
           9, 0.350, ARRAY['x1','x2'], ARRAY['አ'], ARRAY['f1'], ARRAY[]::text[], 2.50, 11, 0.0725, true, 45, 6, 9, 36, 77, now() - interval '1 hour')`,
      );
      const before = await currentRow(w);
      const actor = await w.asUser(admin);

      const res = await saveSettings(w.tx, actor, { patch: { offer_response_hours: 48 }, note: 'tighten' });
      expect(res).toMatchObject({ ok: true, changed: ['offer_response_hours'] });

      await w.asService();
      const after = await currentRow(w);
      expect(after.id).not.toBe(before.id);
      expect(after.offer_response_hours).toBe(48);
      expect(after.created_by_id).toBe(admin);
      sameButFor(before, after, ['offer_response_hours']);
    });
  });

  it('the first read of an empty table creates the all-defaults version', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      await w.rows(`DELETE FROM system_configuration`);
      const actor = await w.asUser(admin);
      const view = await getSettings(w.tx, actor);
      expect(view.values).toMatchObject({ offer_counter_cap: 3, billing_enforce: false, vat_rate: 0.15, reveal_daily_limit: 20 });
      expect(view.values.banned_words_en).toContain('western union');
    });
  });

  it('keeps a history: newest first, who, why, and what changed against the version before', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin', { name: 'Ada Admin' });
      const actor = await w.asUser(admin);
      await saveSettings(w.tx, actor, { patch: { offer_counter_cap: 4, banned_words_en: ['alpha', 'beta'] }, note: 'first' });
      await saveSettings(w.tx, actor, { patch: { offer_counter_cap: 5, banned_words_en: ['beta', 'gamma'] } });

      const history = await getSettingsHistory(w.tx, actor, { limit: 2 });
      expect(history).toHaveLength(2);
      const [latest, earlier] = history;
      expect(latest).toMatchObject({ saved_by_id: admin, saved_by_name: 'Ada Admin', note: null, oldest: false });
      expect(latest!.changes.map((c) => c.key)).toEqual(['banned_words_en', 'offer_counter_cap']);
      expect(latest!.changes.find((c) => c.key === 'banned_words_en')).toMatchObject({ added: ['gamma'], removed: ['alpha'] });
      expect(latest!.changes.find((c) => c.key === 'offer_counter_cap')).toMatchObject({ from: '4', to: '5' });
      expect(earlier).toMatchObject({ note: 'first' });
      expect(earlier!.changes.find((c) => c.key === 'offer_counter_cap')).toMatchObject({ from: '3', to: '4' });
    });
  });

  it('writes an audit row naming the changed keys and the note', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const res = await saveSettings(w.tx, actor, { patch: { vat_rate: 0.2 }, note: 'Q2 VAT change' });
      if (!res.ok) throw new Error('save failed');
      await w.asService();
      const row = await w.one<{ actor_id: string; old_value: Record<string, unknown>; new_value: Record<string, unknown>; note: string }>(
        `SELECT actor_id, old_value, new_value, note FROM audit_logs WHERE entity_type = 'system_configuration' AND entity_id::text = $1`, res.version_id,
      );
      expect(row.actor_id).toBe(admin);
      expect(row.old_value).toEqual({ vat_rate: 0.15 });
      expect(row.new_value).toEqual({ vat_rate: 0.2 });
      expect(row.note).toBe('Q2 VAT change');
    });
  });

  it('returns the field errors instead of saving, and saves nothing', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const before = (await getSettingsHistory(w.tx, actor, { limit: 50 })).length;
      const res = await saveSettings(w.tx, actor, { patch: { offer_counter_cap: 0, vat_rate: 3 } });
      expect(res).toMatchObject({ ok: false });
      if (!res.ok) expect(Object.keys(res.errors).sort()).toEqual(['offer_counter_cap', 'vat_rate']);
      expect((await getSettingsHistory(w.tx, actor, { limit: 50 })).length).toBe(before);
    });
  });

  it('refuses an unchanged patch, an unexplained billing flip and a key that is not a setting', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const current = (await getSettings(w.tx, actor)).values;

      expect(await w.refusal(() => saveSettings(w.tx, actor, { patch: { offer_counter_cap: current.offer_counter_cap } }))).toBe('no_change');
      expect(await w.refusal(() => saveSettings(w.tx, actor, { patch: { billing_enforce: true } }))).toBe('reason_required');
      expect(await w.refusal(() => saveSettings(w.tx, actor, { patch: { billing_enforce: true }, note: '   ' }))).toBe('reason_required');
      expect(await w.refusal(() => saveSettings(w.tx, actor, { patch: { billing_enforce: true }, note: 'Launch day' }))).toBeNull();
    });
  });

  it('the door itself refuses a key outside its list, an out-of-range value and a non-object', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      await w.asUser(admin);
      for (const patch of [`{"boost_cap_per_subcity": 3}`, `{"id": "x"}`, `{"created_by_id": null}`, `{"call_center_working_hours": null}`]) {
        const msg = await w.refusal(() => w.rows(`SELECT public._settings_save($1::jsonb)`, patch));
        expect(msg, patch).toContain('unknown_setting');
      }
      expect(await w.refusal(() => w.rows(`SELECT public._settings_save('{"offer_counter_cap": 99}'::jsonb)`))).toContain('ck_sysconfig_counter_cap');
      expect(await w.refusal(() => w.rows(`SELECT public._settings_save('[1]'::jsonb)`))).toContain('invalid_input');
    });
  });

  it('is Admin only, in the service and in the database', async () => {
    await inWorld(async (w) => {
      const roles = await Promise.all([w.profile('moderator'), w.profile('finance'), w.profile('user')]);
      for (const id of roles) {
        const actor = await w.asUser(id);
        expect(await w.refusal(() => getSettings(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => getSettingsHistory(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => saveSettings(w.tx, actor, { patch: { offer_counter_cap: 5 } }))).toBe('forbidden');
        // the same refusal one layer down
        expect(await w.refusal(() => w.rows(`SELECT public._settings_save('{"offer_counter_cap": 5}'::jsonb)`))).toContain('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT public._settings_current()`))).toContain('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT * FROM public._settings_history(5)`))).toContain('forbidden');
        await w.asService();
      }
    });
  });
});

d('feature flags', () => {
  it('lists every flag the code knows', async () => {
    await inWorld(async (w) => {
      const actor = await w.asUser(await w.profile('admin'));
      const rows = await listFlagsAdmin(w.tx, actor);
      expect(rows.map((r) => r.key).sort()).toEqual([...FLAG_KEYS].sort());
    });
  });

  it('a toggle is audited with the actor; a no-op writes nothing and says so', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin', { name: 'Ada Admin' });
      const actor = await w.asUser(admin);
      const key = 'v2_offers';
      const was = (await listFlagsAdmin(w.tx, actor)).find((f) => f.key === key)!.enabled;

      expect(await setFlag(w.tx, actor, { key, enabled: !was })).toEqual({ changed: true });
      expect(await setFlag(w.tx, actor, { key, enabled: !was })).toEqual({ changed: false });

      const row = (await listFlagsAdmin(w.tx, actor)).find((f) => f.key === key)!;
      expect(row).toMatchObject({ enabled: !was, updated_by_name: 'Ada Admin' });

      const history = await getFlagHistory(w.tx, actor, { key });
      expect(history[0]).toMatchObject({ actor_name: 'Ada Admin', old_enabled: was, new_enabled: !was });
      expect(history.filter((h) => h.new_enabled === !was && h.old_enabled === was)).toHaveLength(1);
    });
  });

  it('stores an audience the evaluator will accept, and refuses every malformed one', async () => {
    await inWorld(async (w) => {
      const actor = await w.asUser(await w.profile('admin'));
      const id = '123e4567-e89b-42d3-a456-426614174000';
      expect(await setFlag(w.tx, actor, { key: 'v2_viewings', enabled: true, audience: { roles: ['moderator', 'admin'], percent: 10, profile_ids: [id] } })).toEqual({ changed: true });
      expect((await listFlagsAdmin(w.tx, actor)).find((f) => f.key === 'v2_viewings')!.audience).toEqual({ roles: ['moderator', 'admin'], percent: 10, profile_ids: [id] });

      // the service (the schema) says so first ...
      for (const audience of [{ roles: [] }, { percent: 101 }, { percent: 1.5 }, { profile_ids: ['nope'] }, { role: ['admin'] }] as never[]) {
        expect(await w.refusal(() => setFlag(w.tx, actor, { key: 'v2_viewings', enabled: true, audience })), JSON.stringify(audience)).toBe('invalid_audience');
      }
      // ... and the door says it again for anything that got past
      for (const audience of [`{"roles":[]}`, `{"roles":["owner"]}`, `{"percent":101}`, `{"percent":-1}`, `{"percent":"5"}`, `{"profile_ids":["nope"]}`, `{"x":1}`, `[]`, `null`]) {
        const msg = await w.refusal(() => w.rows(`SELECT public._set_feature_flag('v2_viewings', true, $1::jsonb)`, audience));
        expect(msg, audience).toContain('invalid_audience');
      }
    });
  });

  it('refuses a flag that does not exist', async () => {
    await inWorld(async (w) => {
      const actor = await w.asUser(await w.profile('admin'));
      expect(await w.refusal(() => setFlag(w.tx, actor, { key: 'v2_made_up', enabled: true }))).toContain('flag_not_found');
    });
  });

  it('is Admin only, in the service and in the database', async () => {
    await inWorld(async (w) => {
      for (const role of ['moderator', 'finance', 'user'] as const) {
        const actor = await w.asUser(await w.profile(role));
        expect(await w.refusal(() => listFlagsAdmin(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => setFlag(w.tx, actor, { key: 'v2_offers', enabled: true }))).toBe('forbidden');
        expect(await w.refusal(() => getFlagHistory(w.tx, actor, { key: 'v2_offers' }))).toBe('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT public._set_feature_flag('v2_offers', true, '{}'::jsonb)`))).toContain('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT * FROM public._flags_admin_list()`))).toContain('forbidden');
        await w.asService();
      }
    });
  });
});

d('dashboard', () => {
  it('shows each role its own sections and nothing else', async () => {
    await inWorld(async (w) => {
      const [admin, moderator, finance] = [await w.profile('admin'), await w.profile('moderator'), await w.profile('finance')];

      const a = await getAdminDashboard(w.tx, await w.asUser(admin));
      expect([a.moderation, a.payments, a.monetization].every((s) => s !== null)).toBe(true);

      const m = await getAdminDashboard(w.tx, await w.asUser(moderator));
      expect(m.moderation).not.toBeNull();
      expect(m.payments).toBeNull();
      expect(m.monetization).toBeNull();
      expect(m.platform.listings_active).toBeTypeOf('number');

      const f = await getAdminDashboard(w.tx, await w.asUser(finance));
      expect(f.moderation).toBeNull();
      expect(f.payments).not.toBeNull();
      expect(f.monetization).not.toBeNull();
      expect(f.sla).toEqual({ moderation_hours: 24, verification_hours: 48, payment_hours: 24 });
    });
  });

  it('refuses a member, and the database refuses a role that asks for another role section', async () => {
    await inWorld(async (w) => {
      const member = await w.asUser(await w.profile('user'));
      expect(await w.refusal(() => getAdminDashboard(w.tx, member))).toBe('forbidden');
      expect(await w.refusal(() => w.rows(`SELECT public._dash_platform()`))).toContain('forbidden');

      await w.asService();
      await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => w.rows(`SELECT public._dash_payments(24)`))).toContain('forbidden');
      expect(await w.refusal(() => w.rows(`SELECT public._dash_monetization(30)`))).toContain('forbidden');

      await w.asService();
      await w.asUser(await w.profile('finance'));
      expect(await w.refusal(() => w.rows(`SELECT public._dash_moderation(24, 48)`))).toContain('forbidden');
    });
  });

  it('counts the moderation queues and the ones past the SLA', async () => {
    await inWorld(async (w) => {
      const moderator = await w.profile('moderator');
      const before = (await getAdminDashboard(w.tx, await w.asUser(moderator))).moderation!;

      await w.asService();
      const owner = await w.lister();
      const late = await w.listing(owner, { status: 'pending_review' });
      const fresh = await w.listing(owner, { status: 'pending_review' });
      await w.rows(`UPDATE listings SET review_queued_at = now() - interval '30 hours' WHERE id = $1::uuid`, late);
      await w.rows(`UPDATE listings SET review_queued_at = now() - interval '1 hour' WHERE id = $1::uuid`, fresh);
      await w.rows(`INSERT INTO listing_reports (listing_id, reporter_id, reasons) VALUES ($1::uuid, $2::uuid, ARRAY['scam'])`, fresh, await w.profile('user'));
      const lister = await w.profile('user');
      await w.rows(
        `INSERT INTO verifications (profile_id, kind, status, document_type, evidence_keys, created_at)
         VALUES ($1::uuid, 'identity', 'submitted', 'national_id', ARRAY['verifications/x/a.jpg'], now() - interval '50 hours')`, lister,
      );
      // a phone row is never in the queue
      await w.rows(`INSERT INTO verifications (profile_id, kind, status, created_at) VALUES ($1::uuid, 'phone', 'submitted', now() - interval '90 hours')`, await w.profile('user'));

      const after = (await getAdminDashboard(w.tx, await w.asUser(moderator))).moderation!;
      expect(after.listings_pending - before.listings_pending).toBe(2);
      expect(after.listings_breached - before.listings_breached).toBe(1);
      expect(after.listings_oldest_minutes).toBeGreaterThanOrEqual(30 * 60);
      expect(after.reports_open - before.reports_open).toBe(1);
      expect(after.verifications_pending - before.verifications_pending).toBe(1);
      expect(after.verifications_breached - before.verifications_breached).toBe(1);
      expect(after.verifications_oldest_minutes).toBeGreaterThanOrEqual(50 * 60);
    });
  });

  it('counts receipts waiting, those past the SLA, and revenue today and this month', async () => {
    await inWorld(async (w) => {
      const finance = await w.profile('finance');
      const before = (await getAdminDashboard(w.tx, await w.asUser(finance))).payments!;

      await w.asService();
      const buyer = await w.profile('user');
      let n = 0;
      const order = async (status: string, total: string, confirmedAt: string | null): Promise<string> => {
        const r = await w.one<{ id: string }>(
          `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at, confirmed_at)
           VALUES ($1::uuid, $2, $3::"OrderStatus", $4::numeric, 0, $4::numeric, now() + interval '7 days', $5::timestamptz) RETURNING id`,
          buyer, reference(++n), status, total, confirmedAt,
        );
        return r.id;
      };
      const receipt = async (orderId: string, hoursAgo: number): Promise<void> => {
        const p = await w.one<{ id: string }>(`INSERT INTO payments (order_id, amount, status) VALUES ($1::uuid, 100, 'pending') RETURNING id`, orderId);
        await w.rows(
          `INSERT INTO payment_receipts (payment_id, storage_key, sha256, payer_name, paid_at, uploaded_at)
           VALUES ($1::uuid, $2, $3, 'P', now(), now() - make_interval(hours => $4::int))`,
          p.id, `receipts/${orderId}.jpg`, `${'0'.repeat(63)}${n}`, hoursAgo,
        );
      };
      await receipt(await order('payment_submitted', '100', null), 30);
      await receipt(await order('payment_submitted', '100', null), 2);
      await order('awaiting_payment', '100', null);
      await order('confirmed', '250.50', new Date().toISOString());
      await order('refunded', '999', new Date().toISOString());

      const after = (await getAdminDashboard(w.tx, await w.asUser(finance))).payments!;
      expect(after.receipts_waiting - before.receipts_waiting).toBe(2);
      expect(after.receipts_breached - before.receipts_breached).toBe(1);
      expect(after.receipts_oldest_minutes).toBeGreaterThanOrEqual(30 * 60);
      expect(after.awaiting_payment_orders - before.awaiting_payment_orders).toBe(1);
      expect(after.revenue_today.orders - before.revenue_today.orders).toBe(1);
      expect(Number(after.revenue_today.total) - Number(before.revenue_today.total)).toBeCloseTo(250.5, 2);
      expect(Number(after.revenue_month.total) - Number(before.revenue_month.total)).toBeCloseTo(250.5, 2);
    });
  });

  it('counts the funnel: started, holding a slot, paid, live', async () => {
    await inWorld(async (w) => {
      const finance = await w.profile('finance');
      const before = (await getAdminDashboard(w.tx, await w.asUser(finance))).monetization!.funnel;

      await w.asService();
      const owner = await w.lister();
      const draft = await w.listing(owner, { status: 'draft' });
      const free = await w.listing(owner, { status: 'active' });
      const paid = await w.listing(owner, { status: 'active' });
      const slot = async (listing: string, source: string): Promise<void> => {
        await w.rows(
          `INSERT INTO entitlements (user_id, kind, source, status, duration_days, consumed_by_listing_id, consumed_at)
           VALUES ($1::uuid, 'listing_slot', $2::"EntitlementSource", 'consumed', 30, $3::uuid, now())`, owner, source, listing,
        );
      };
      await slot(free, 'grant');
      await slot(paid, 'credit');
      expect(draft).toBeTruthy();
      // a listing older than the window is not in the funnel
      const old = await w.listing(owner, { status: 'active' });
      await w.rows(`UPDATE listings SET created_at = now() - interval '45 days' WHERE id = $1::uuid`, old);

      const after = (await getAdminDashboard(w.tx, await w.asUser(finance))).monetization!.funnel;
      expect(after.days).toBe(30);
      expect(after.drafts - before.drafts).toBe(3);
      expect(after.slot - before.slot).toBe(2);
      expect(after.paid_slot - before.paid_slot).toBe(1);
      expect(after.live - before.live).toBe(2);
    });
  });

  it('carries the three seeded plans, and live boosts by kind', async () => {
    await inWorld(async (w) => {
      const m = (await getAdminDashboard(w.tx, await w.asUser(await w.profile('admin')))).monetization!;
      expect(m.subscriptions.by_plan.map((p) => p.code).sort()).toEqual(['agency', 'basic', 'pro']);
      expect(Object.keys(m.boosts_live).sort()).toEqual(['featured', 'premium']);
    });
  });
});

describe('codeOf', () => {
  it('is imported so the harness error shape stays covered', () => {
    expect(codeOf(new Error('x'))).toBe('x');
  });
});
