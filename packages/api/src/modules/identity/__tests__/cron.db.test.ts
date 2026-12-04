/**
 * S3.4: the system side of verification against a real database: the phone row an OTP records, the daily expiry and reminder
 * passes, the evidence purge, and the activity cache behind "Responds quickly". These are service-role functions with no actor,
 * so each test says what a lister could and could not do to reach them (`review.db.test.ts` proves `authenticated` is refused).
 */
import { describe, expect, it } from 'vitest';

import { processBadgeRefreshCron } from '../../../cron/badge-refresh';
import { processVerificationExpiryCron } from '../../../cron/verification-expiry';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { getTrustBadges } from '../badges';
import { approvedRow, DAY, dayFromNow, individual, notices } from './helpers';

const d = describe.skipIf(!hasDatabase);

const phoneRows = (w: World, p: string) =>
  w.rows<{ status: string; document_no: string | null; reason_code: string | null }>(
    `SELECT status::text, document_no, reason_code FROM verifications WHERE profile_id = $1::uuid AND kind = 'phone' ORDER BY created_at, status`, p);

d('_record_phone_verification (the OTP hook)', () => {
  it('records an approved phone row for the number that passed its OTP, and audits it', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      const r = await w.one<{ ok: boolean }>(`SELECT public._record_phone_verification($1::uuid, '+251911223344') AS ok`, p);
      expect(r.ok).toBe(true);
      expect(await phoneRows(w, p)).toEqual([{ status: 'approved', document_no: '+251911223344', reason_code: null }]);
      const row = await w.one<{ document_type: string; reviewed_by: string | null; expires_on: Date | null }>(
        `SELECT document_type, reviewed_by, expires_on FROM verifications WHERE profile_id = $1::uuid AND kind = 'phone'`, p);
      expect(row).toEqual({ document_type: 'otp', reviewed_by: null, expires_on: null });
      expect((await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'phone_verified' AND entity_id = $1::uuid`, p))).toHaveLength(1);
      await w.asUser(p);
      expect(await getTrustBadges(w.tx, p)).toEqual(['phone_verified']);
    }));

  it('is a no-op for the same number again', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await w.rows(`SELECT public._record_phone_verification($1::uuid, '+251911223344')`, p);
      const again = await w.one<{ ok: boolean }>(`SELECT public._record_phone_verification($1::uuid, '+251911223344') AS ok`, p);
      expect(again.ok).toBe(false);
      expect(await phoneRows(w, p)).toHaveLength(1);
    }));

  it('re-verifies on a new number: the old row is revoked through the guard, the new one approved', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await w.rows(`SELECT public._record_phone_verification($1::uuid, '+251911223344')`, p);
      const r = await w.one<{ ok: boolean }>(`SELECT public._record_phone_verification($1::uuid, '+251922334455') AS ok`, p);
      expect(r.ok).toBe(true);
      const rows = await phoneRows(w, p);
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual({ status: 'revoked', document_no: '+251911223344', reason_code: 'number_changed' });
      expect(rows).toContainEqual({ status: 'approved', document_no: '+251922334455', reason_code: null });
      expect(await getTrustBadges(w.tx, p)).toEqual(['phone_verified']);
    }));

  it('replaces a migrated row that has no number recorded', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await approvedRow(w, p, 'phone');
      await w.rows(`SELECT public._record_phone_verification($1::uuid, '+251911223344')`, p);
      const rows = await phoneRows(w, p);
      expect(rows.filter((r) => r.status === 'approved')).toEqual([{ status: 'approved', document_no: '+251911223344', reason_code: null }]);
    }));

  it('leaves the lifecycle gate working: a lister whose phone is recorded can pass `hasVerifiedPhone`', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await w.rows(`SELECT public._record_phone_verification($1::uuid, '+251911223344')`, p);
      const { hasVerifiedPhone } = await import('../../listings/queries');
      await w.asUser(p);
      expect(await hasVerifiedPhone(w.tx, p)).toBe(true);
    }));

  it('does nothing for a profile that does not exist yet, and refuses a blank number', () =>
    inWorld(async (w) => {
      const r = await w.one<{ ok: boolean }>(`SELECT public._record_phone_verification('00000000-0000-4000-8000-000000000999'::uuid, '+251911223344') AS ok`);
      expect(r.ok).toBe(false);
      const p = await w.profile();
      expect(await w.refusal(() => w.rows(`SELECT public._record_phone_verification($1::uuid, '  ')`, p))).toContain('invalid_phone');
    }));
});

d('_expire_verifications', () => {
  it('revokes an approved row whose end date has passed, audits it, and tells its owner', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await approvedRow(w, p, 'business_license', dayFromNow(-1));
      const n = await w.one<{ n: number }>(`SELECT public._expire_verifications() AS n`);
      expect(n.n).toBeGreaterThanOrEqual(1);
      const r = await w.one<{ status: string; reason_code: string; revoked_at: Date; revoked_by: string | null }>(
        `SELECT status::text, reason_code, revoked_at, revoked_by FROM verifications WHERE id = $1::uuid`, id);
      expect(r).toMatchObject({ status: 'revoked', reason_code: 'expired', revoked_by: null });
      expect(r.revoked_at).toBeInstanceOf(Date);
      expect((await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'verification_expired' AND entity_id = $1::uuid`, id))).toHaveLength(1);
      expect(await notices(w, p)).toEqual([{ key: 'verification.expired', entity_id: id, vars: { kind: 'business_license' } }]);
    }));

  it('leaves alone what has not ended, what is not approved, and the phone row', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const today = await approvedRow(w, p, 'identity', dayFromNow(0));
      const future = await approvedRow(w, p, 'business_license', dayFromNow(40));
      const none = await w.profile();
      const noEnd = await approvedRow(w, none, 'identity', null);
      const rejected = await w.one<{ id: string }>(`INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1::uuid, 'identity', 'rejected', current_date - 5) RETURNING id`, p);
      await w.rows(`SELECT public._expire_verifications()`);
      const status = async (id: string) => (await w.one<{ s: string }>(`SELECT status::text AS s FROM verifications WHERE id = $1::uuid`, id)).s;
      expect(await status(today)).toBe('approved');
      expect(await status(future)).toBe('approved');
      expect(await status(noEnd)).toBe('approved');
      expect(await status(rejected.id)).toBe('rejected');
      expect((await phoneRows(w, p))[0]?.status).toBe('approved');
      expect(await notices(w, p)).toEqual([]);
    }));

  it('is idempotent: the second run changes and tells nobody', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await approvedRow(w, p, 'business_license', dayFromNow(-3));
      await w.rows(`SELECT public._expire_verifications()`);
      const again = await w.one<{ n: number }>(`SELECT public._expire_verifications() AS n`);
      expect(again.n).toBe(0);
      expect(await notices(w, p)).toHaveLength(1);
    }));
});

d('_remind_verification_expiry', () => {
  const flags = (w: World, id: string) =>
    w.one<{ r30: Date | null; r7: Date | null }>(`SELECT reminded_30d_at AS r30, reminded_7d_at AS r7 FROM verifications WHERE id = $1::uuid`, id);

  it('sends the T-30d notice once, for a document that ends within 30 days but not within 7', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await approvedRow(w, p, 'business_license', dayFromNow(30));
      const out = await w.one<{ r: { t30: number; t7: number } }>(`SELECT public._remind_verification_expiry() AS r`);
      expect(out.r.t30).toBeGreaterThanOrEqual(1);
      expect(await notices(w, p)).toEqual([{ key: 'verification.expiring', entity_id: id, vars: { kind: 'business_license', days: 30 } }]);
      const f = await flags(w, id);
      expect(f.r30).not.toBeNull();
      expect(f.r7).toBeNull();
      await w.rows(`SELECT public._remind_verification_expiry()`);
      expect(await notices(w, p)).toHaveLength(1);
    }));

  it('sends the T-7d notice once more a week later, with the days left', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await approvedRow(w, p, 'business_license', dayFromNow(30));
      await w.rows(`SELECT public._remind_verification_expiry()`);
      await w.rows(`UPDATE verifications SET expires_on = current_date + 7 WHERE id = $1::uuid`, id);
      const out = await w.one<{ r: { t30: number; t7: number } }>(`SELECT public._remind_verification_expiry() AS r`);
      expect(out.r.t7).toBeGreaterThanOrEqual(1);
      const sent = await notices(w, p);
      expect(sent.map((n) => n.vars.days)).toEqual([30, 7]);
      await w.rows(`SELECT public._remind_verification_expiry()`);
      expect(await notices(w, p)).toHaveLength(2);
    }));

  it('sends only the T-7d notice to a document first seen inside the last week (no late "30 days")', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await approvedRow(w, p, 'identity', dayFromNow(5));
      await w.rows(`SELECT public._remind_verification_expiry()`);
      expect((await notices(w, p)).map((n) => n.vars.days)).toEqual([5]);
      const f = await flags(w, id);
      expect(f.r7).not.toBeNull();
      expect(f.r30).not.toBeNull();
      await w.rows(`UPDATE verifications SET expires_on = current_date + 20 WHERE id = $1::uuid`, id);
      await w.rows(`SELECT public._remind_verification_expiry()`);
      expect(await notices(w, p)).toHaveLength(1);
    }));

  it('reminds on the day of expiry itself, and not about a document with no end date, a distant one, or an ended one', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const todayRow = await approvedRow(w, p, 'identity', dayFromNow(0));
      const far = await individual(w);
      await approvedRow(w, far, 'identity', dayFromNow(31));
      const none = await individual(w);
      await approvedRow(w, none, 'identity', null);
      const ended = await individual(w);
      await approvedRow(w, ended, 'identity', dayFromNow(-1));
      await w.rows(`SELECT public._remind_verification_expiry()`);
      expect(await notices(w, p)).toEqual([{ key: 'verification.expiring', entity_id: todayRow, vars: { kind: 'identity', days: 0 } }]);
      for (const other of [far, none, ended]) expect(await notices(w, other)).toEqual([]);
    }));
});

d('the verification-expiry cron', () => {
  const fakeBucket = () => {
    const removed: string[][] = [];
    return { removed, deps: (w: World, over: { configured?: boolean; fail?: boolean } = {}) => ({
      db: w.tx as never,
      docsConfigured: () => over.configured ?? true,
      removeObjects: async (keys: string[]) => {
        if (over.fail) throw new Error('bucket down');
        removed.push(keys);
      },
    }) };
  };

  async function decided(w: World, p: string, status: 'rejected' | 'revoked', daysAgo: number, keys: string[]) {
    const stamp = new Date(Date.now() - daysAgo * DAY).toISOString();
    const r = await w.one<{ id: string }>(
      `INSERT INTO verifications (profile_id, kind, status, evidence_keys, reviewed_at, revoked_at)
       VALUES ($1::uuid, 'identity', $2::"VerificationStatus", $3::text[], $4::timestamptz, $5::timestamptz) RETURNING id`,
      p, status, keys, status === 'rejected' ? stamp : null, status === 'revoked' ? stamp : null);
    return r.id;
  }

  it('deletes the evidence 90 days after a rejection or a revocation, and clears the keys', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const old = await decided(w, p, 'rejected', 91, ['verifications/a/1.jpg', 'verifications/a/2.jpg']);
      const oldRevoked = await decided(w, p, 'revoked', 120, ['verifications/a/3.jpg']);
      const recent = await decided(w, p, 'rejected', 89, ['verifications/a/4.jpg']);
      const approved = await approvedRow(w, p, 'identity');
      await w.rows(`UPDATE verifications SET evidence_keys = ARRAY['verifications/a/5.jpg'] WHERE id = $1::uuid`, approved);
      const bucket = fakeBucket();
      const result = await processVerificationExpiryCron(new Date(), bucket.deps(w));
      expect(result.purged).toBeGreaterThanOrEqual(2);
      expect(bucket.removed.flat().sort()).toEqual(expect.arrayContaining(['verifications/a/1.jpg', 'verifications/a/2.jpg', 'verifications/a/3.jpg']));
      expect(bucket.removed.flat()).not.toContain('verifications/a/4.jpg');
      expect(bucket.removed.flat()).not.toContain('verifications/a/5.jpg');
      const keys = async (id: string) => (await w.one<{ k: string[]; at: Date | null }>(`SELECT evidence_keys AS k, evidence_purged_at AS at FROM verifications WHERE id = $1::uuid`, id));
      expect((await keys(old)).k).toEqual([]);
      expect((await keys(old)).at).toBeInstanceOf(Date);
      expect((await keys(oldRevoked)).k).toEqual([]);
      expect((await keys(recent)).k).toEqual(['verifications/a/4.jpg']);
      expect((await keys(approved)).k).toEqual(['verifications/a/5.jpg']);
      // a second run has nothing left to purge
      const again = await processVerificationExpiryCron(new Date(), bucket.deps(w));
      expect(again.purged).toBe(0);
    }));

  it('keeps the keys when the bucket cannot delete, and tries again on the next run', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await decided(w, p, 'rejected', 200, ['verifications/a/1.jpg']);
      const bucket = fakeBucket();
      const failed = await processVerificationExpiryCron(new Date(), bucket.deps(w, { fail: true }));
      expect(failed.purged).toBe(0);
      const row = await w.one<{ k: string[]; at: Date | null }>(`SELECT evidence_keys AS k, evidence_purged_at AS at FROM verifications WHERE id = $1::uuid`, id);
      expect(row).toEqual({ k: ['verifications/a/1.jpg'], at: null });
      const ok = await processVerificationExpiryCron(new Date(), bucket.deps(w));
      expect(ok.purged).toBeGreaterThanOrEqual(1);
    }));

  it('purges nothing when the private bucket is not configured, but still expires and reminds', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await decided(w, p, 'rejected', 200, ['verifications/a/1.jpg']);
      const ended = await individual(w);
      const endedRow = await approvedRow(w, ended, 'identity', dayFromNow(-1));
      const bucket = fakeBucket();
      const result = await processVerificationExpiryCron(new Date(), bucket.deps(w, { configured: false }));
      expect(result).toMatchObject({ purged: 0, purgeSkipped: 'private bucket not configured' });
      expect(result.expired).toBeGreaterThanOrEqual(1);
      expect(bucket.removed).toEqual([]);
      expect((await w.one<{ s: string }>(`SELECT status::text AS s FROM verifications WHERE id = $1::uuid`, endedRow)).s).toBe('revoked');
    }));

  it('does not purge a row it revoked in this very run', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const id = await approvedRow(w, p, 'identity', dayFromNow(-1));
      await w.rows(`UPDATE verifications SET evidence_keys = ARRAY['verifications/a/9.jpg'], updated_at = now() - interval '200 days' WHERE id = $1::uuid`, id);
      const bucket = fakeBucket();
      await processVerificationExpiryCron(new Date(), bucket.deps(w));
      expect(bucket.removed.flat()).not.toContain('verifications/a/9.jpg');
    }));
});

d('profile activity and "Responds quickly" (_refresh_profile_activity_stats)', () => {
  const stat = (w: World, p: string) =>
    w.one<{ responds_quickly: boolean; threads_30d: number }>(`SELECT responds_quickly, threads_30d FROM profile_activity_stats WHERE profile_id = $1::uuid`, p);

  /**
   * S5.4 measures the two columns from real threads (`contact.db.test.ts` proves the measurement itself, the unanswered and the too-young ones
   * included): here a thread is a seeker's first message and, `replyAfter` minutes later, the lister's answer. `null` is never answered.
   */
  async function threads(w: World, lister: string, listing: string, count: number, replyAfter: number | null): Promise<void> {
    for (let i = 0; i < count; i++) {
      await w.asService();
      const seeker = await w.lister();
      const c = await w.one<{ id: string }>(`INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, listing, seeker, lister);
      await w.rows(`INSERT INTO messages (conversation_id, sender_id, kind, body, created_at) VALUES ($1::uuid, $2::uuid, 'text', 'Hello', now() - interval '10 days')`, c.id, seeker);
      if (replyAfter !== null) {
        await w.rows(`INSERT INTO messages (conversation_id, sender_id, kind, body, created_at) VALUES ($1::uuid, $2::uuid, 'text', 'Hi', now() - interval '10 days' + make_interval(mins => $3::int))`, c.id, lister, replyAfter);
      }
    }
  }

  it('makes a row for every lister, and nobody responds quickly while nothing is measured', () =>
    inWorld(async (w) => {
      const lister = await individual(w);
      await w.listing(lister, { status: 'active' });
      const bystander = await individual(w);
      const result = await processBadgeRefreshCron(new Date(), w.tx as never);
      expect(result.rowsRefreshed).toBeGreaterThanOrEqual(1);
      expect(await stat(w, lister)).toEqual({ responds_quickly: false, threads_30d: 0 });
      expect(await w.rows(`SELECT 1 FROM profile_activity_stats WHERE profile_id = $1::uuid`, bystander)).toHaveLength(0);
    }));

  it('applies the two thresholds of system_configuration to the measured threads', () =>
    inWorld(async (w) => {
      // the defaults: median first reply within 4 hours over at least 5 conversations
      const cases: Array<[string, number | null, number, boolean]> = [
        ['fast and busy', 30, 9, true],
        ['exactly the limit', 240, 5, true],
        ['a minute too slow', 241, 9, false],
        ['too few conversations', 10, 4, false],
        ['never replied', null, 9, false],
      ];
      for (const [name, replyAfter, count, expected] of cases) {
        await w.asService();
        const p = await individual(w);
        const listing = await w.listing(p, { status: 'active' });
        await threads(w, p, listing, count, replyAfter);
        await processBadgeRefreshCron(new Date(), w.tx as never);
        expect((await stat(w, p)).responds_quickly, name).toBe(expected);
      }
    }));

  it('reads the thresholds from the newest configuration, not from the code', () =>
    inWorld(async (w) => {
      await w.rows(`INSERT INTO system_configuration (id, badge_fast_reply_hours, badge_fast_reply_min_threads) VALUES (gen_random_uuid()::text, 1, 2)`);
      const p = await individual(w);
      const pl = await w.listing(p, { status: 'active' });
      await threads(w, p, pl, 2, 59);
      const q = await individual(w);
      const ql = await w.listing(q, { status: 'active' });
      await threads(w, q, ql, 2, 61);
      await processBadgeRefreshCron(new Date(), w.tx as never);
      expect((await stat(w, p)).responds_quickly).toBe(true);
      expect((await stat(w, q)).responds_quickly).toBe(false);
      expect((await w.one<{ h: string; m: string }>(`SELECT public._cfg('badge_fast_reply_hours')::text AS h, public._cfg('badge_fast_reply_min_threads')::text AS m`))).toEqual({ h: '1.00', m: '2' });
    }));

  it('drops the flag again when the numbers fall', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      const listing = await w.listing(p, { status: 'active' });
      await threads(w, p, listing, 9, 30);
      await processBadgeRefreshCron(new Date(), w.tx as never);
      expect((await stat(w, p)).responds_quickly).toBe(true);
      // nine more threads the lister never answered: the median climbs past the limit
      await threads(w, p, listing, 10, null);
      await processBadgeRefreshCron(new Date(), w.tx as never);
      expect((await stat(w, p)).responds_quickly).toBe(false);
    }));

  it('keeps the configuration defaults the code assumes, and refuses a value out of range', () =>
    inWorld(async (w) => {
      expect((await w.one<{ h: string; m: string }>(`SELECT public._cfg('badge_fast_reply_hours')::text AS h, public._cfg('badge_fast_reply_min_threads')::text AS m`))).toEqual({ h: '4', m: '5' });
      expect(await w.refusal(() => w.rows(`INSERT INTO system_configuration (id, badge_fast_reply_hours) VALUES ('x1', 0)`))).toContain('ck_sysconfig_badge_fast_reply_hours');
      expect(await w.refusal(() => w.rows(`INSERT INTO system_configuration (id, badge_fast_reply_min_threads) VALUES ('x2', 0)`))).toContain('ck_sysconfig_badge_fast_reply_min_threads');
      expect(await w.refusal(() => w.rows(`SELECT public._cfg('badge_typo')`))).toContain('unknown_setting');
    }));
});
