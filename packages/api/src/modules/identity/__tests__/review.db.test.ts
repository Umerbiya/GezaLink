/**
 * S3.4: the moderator's side against a real database, as the real roles: approve, reject and revoke through `_move_verification`
 * (status, reviewer columns, audit row and the lister's notice together), who may and may not, the guard trigger behind it,
 * and the staff queue. Revoke removes the badge in the same transaction because the badge is derived.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, id, openRolledBackTx, type Tx as PgTx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { MAX_EVIDENCE_BYTES } from '../rules';
import { getListingBadges, getProfileBadges, getTrustBadges, hasTrustBadge } from '../badges';
import { approveVerification, rejectVerification, revokeVerification } from '../transitions';
import {
  getEvidenceLinks,
  getVerificationCounts,
  getVerificationDetail,
  listVerificationQueue,
  submitVerification,
} from '../verification';
import { agency, approvedRow, dayFromNow, fakeDeps, individual, keysFor, notices, submittedRow } from './helpers';

const d = describe.skipIf(!hasDatabase);

async function mod(w: World, role: 'moderator' | 'admin' | 'finance' = 'moderator') {
  await w.asService();
  const id = await w.profile(role);
  return { id, actor: await w.asUser(id) };
}

d('approveVerification', () => {
  it('approves: status, reviewer, audit row, the lister\'s notice and the badge, all at once', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      const item = await approveVerification(w.tx, m.actor, { id: row.id, note: 'Checked against the original' }, deps);
      expect(item).toMatchObject({ status: 'approved', reason_code: null, note: null });
      expect(item.decided_at).not.toBeNull();

      await w.asService();
      const r = await w.one<{ status: string; reviewed_by: string; reviewed_at: Date; note: string }>(
        `SELECT status, reviewed_by, reviewed_at, note FROM verifications WHERE id = $1::uuid`, row.id);
      expect(r).toMatchObject({ status: 'approved', reviewed_by: m.id, note: 'Checked against the original' });
      const audit = await w.rows<{ action: string; actor_id: string }>(
        `SELECT action, actor_id FROM audit_logs WHERE entity_type = 'verification' AND entity_id = $1::uuid ORDER BY created_at, action`, row.id);
      expect(audit.map((a) => a.action)).toContain('verification_approved');
      expect(audit.find((a) => a.action === 'verification_approved')?.actor_id).toBe(m.id);
      expect(await notices(w, me)).toEqual([{ key: 'verification.approved', entity_id: row.id, vars: { kind: 'identity', reason_code: null, note: 'Checked against the original' } }]);

      await w.asUser(me);
      expect(await getTrustBadges(w.tx, me)).toEqual(['verified_owner', 'phone_verified']);
    }));

  it('a licence ends on the date it carries, and the moderator may correct that date from the document', () =>
    inWorld(async (w) => {
      const me = await agency(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps, { kind: 'business_license', expiresOn: dayFromNow(100) });
      const m = await mod(w);
      const item = await approveVerification(w.tx, m.actor, { id: row.id, expires_on: dayFromNow(365) }, deps);
      expect(item.expires_on).toBe(dayFromNow(365));
      await w.asUser(me);
      expect(await getTrustBadges(w.tx, me)).toContain('verified_agency');
    }));

  it('refuses an end date in the past or a malformed one (invalid_expiry), and leaves the row waiting', () =>
    inWorld(async (w) => {
      const me = await agency(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps, { kind: 'business_license' });
      const m = await mod(w);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id, expires_on: dayFromNow(-1) }, deps))).toBe('invalid_expiry');
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id, expires_on: 'soon' }, deps))).toBe('invalid_expiry');
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status FROM verifications WHERE id = $1::uuid`, row.id)).status).toBe('submitted');
    }));

  it('will not approve a document nobody can open (evidence_missing, fail-closed)', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      deps.present.delete(row.keys[1]!);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id }, deps))).toBe('evidence_missing');
      const down = { ...deps, objectSize: async () => null };
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id }, down))).toBe('evidence_missing');
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status FROM verifications WHERE id = $1::uuid`, row.id)).status).toBe('submitted');
      expect(await notices(w, me)).toEqual([]);
    }));

  it('will not approve a file over the size cap (file_too_large), and leaves the row and the object alone (R2.3)', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      deps.sizes.set(row.keys[0]!, MAX_EVIDENCE_BYTES + 1);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id }, deps))).toBe('file_too_large');
      expect(deps.deleted).toEqual([]);
      await w.asService();
      expect((await w.one<{ status: string }>(`SELECT status FROM verifications WHERE id = $1::uuid`, row.id)).status).toBe('submitted');
    }));

  it('an admin may too; finance may not; a lister may not approve their own', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const fin = await mod(w, 'finance');
      expect(await w.refusal(() => approveVerification(w.tx, fin.actor, { id: row.id }, deps))).toBe('forbidden');
      const self = await w.asUser(me);
      expect(await w.refusal(() => approveVerification(w.tx, self, { id: row.id }, deps))).toBe('forbidden');
      await w.asService();
      const adm = await mod(w, 'admin');
      expect((await approveVerification(w.tx, adm.actor, { id: row.id }, deps)).status).toBe('approved');
    }));

  it('a stranger is refused for every id, and a moderator gets verification_not_found for one that is not there', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const row = await submittedRow(w, me, fakeDeps());
      await w.asService();
      const stranger = await w.asUser(await individual(w));
      // forbidden for every id, so nothing says which ids exist
      expect(await w.refusal(() => approveVerification(w.tx, stranger, { id: row.id }, fakeDeps()))).toBe('forbidden');
      expect(await w.refusal(() => approveVerification(w.tx, stranger, { id: '00000000-0000-4000-8000-000000000999' }, fakeDeps()))).toBe('forbidden');
      await w.asService();
      const m = await mod(w);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: '00000000-0000-4000-8000-000000000999' }, fakeDeps()))).toBe('verification_not_found');
    }));

  it('a moderator cannot review their own verification (separation of duties), in the matrix and in the door', () =>
    inWorld(async (w) => {
      const m = await mod(w);
      await w.asService();
      const deps = fakeDeps();
      const own = await w.one<{ id: string }>(
        `INSERT INTO verifications (profile_id, kind, status, document_type, evidence_keys) VALUES ($1::uuid, 'identity', 'submitted', 'national_id', ARRAY['verifications/x/a.jpg']) RETURNING id`, m.id);
      deps.present.add('verifications/x/a.jpg');
      await w.asUser(m.id);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: own.id }, deps))).toBe('forbidden');
      // the door says the same even when the matrix is bypassed
      expect(await w.refusal(() => w.rows(`SELECT public._move_verification($1::uuid, 'approved'::"VerificationStatus")`, own.id))).toContain('forbidden');
    }));

  it('a suspended moderator is refused (account_suspended)', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      await w.asService();
      const id = await w.profile('moderator', { status: 'suspended' });
      const actor = await w.asUser(id);
      expect(await w.refusal(() => approveVerification(w.tx, actor, { id: row.id }, deps))).toBe('account_suspended');
    }));

  it('only a waiting row can be approved (invalid_status), and never a phone row', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      await approveVerification(w.tx, m.actor, { id: row.id }, deps);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: row.id }, deps))).toBe('invalid_status');
      expect(await w.refusal(() => rejectVerification(w.tx, m.actor, { id: row.id, reason_code: 'unreadable' }))).toBe('invalid_status');
      await w.asService();
      const phone = await w.one<{ id: string }>(`SELECT id FROM verifications WHERE profile_id = $1::uuid AND kind = 'phone'`, me);
      await w.asUser(m.id);
      expect(await w.refusal(() => approveVerification(w.tx, m.actor, { id: phone.id }, deps))).toBe('invalid_status');
      expect(await w.refusal(() => revokeVerification(w.tx, m.actor, { id: phone.id, reason_code: 'document_invalid' }))).toBe('invalid_status');
    }));
});

d('rejectVerification', () => {
  it('rejects with a reason and a note, tells the lister, and lets them submit again', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      const item = await rejectVerification(w.tx, m.actor, { id: row.id, reason_code: 'unreadable', note: ' The back is cut off ' });
      expect(item).toMatchObject({ status: 'rejected', reason_code: 'unreadable', note: 'The back is cut off' });
      await w.asService();
      expect(await notices(w, me)).toEqual([{ key: 'verification.rejected', entity_id: row.id, vars: { kind: 'identity', reason_code: 'unreadable', note: 'The back is cut off' } }]);
      expect((await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'verification_rejected' AND entity_id = $1::uuid`, row.id))).toHaveLength(1);
      // no badge, and a new submission is allowed
      const actor = await w.asUser(me);
      expect(await hasTrustBadge(w.tx, me)).toBe(false);
      const keys = keysFor(me, 1);
      deps.present.add(keys[0]!);
      expect((await submitVerification(w.tx, actor, { kind: 'identity', document_type: 'passport', document_no: 'EP1234567', name_on_document: 'Abebe Kebede Tadesse', evidence_keys: keys }, deps)).status).toBe('submitted');
    }));

  it.each([
    ['no reason', { reason_code: '' }, 'invalid_reason'],
    ['an unknown reason', { reason_code: 'because' }, 'invalid_reason'],
    ['a system reason', { reason_code: 'expired' }, 'invalid_reason'],
    ['the other reason without a note', { reason_code: 'other' }, 'note_required'],
    ['the other reason with a blank note', { reason_code: 'other', note: '   ' }, 'note_required'],
  ] as const)('refuses %s', (_n, input, code) =>
    inWorld(async (w) => {
      const me = await individual(w);
      const row = await submittedRow(w, me, fakeDeps());
      const m = await mod(w);
      expect(await w.refusal(() => rejectVerification(w.tx, m.actor, { id: row.id, ...input }))).toBe(code);
    }));

  it('accepts every reason of the list, and `other` with a note', () =>
    inWorld(async (w) => {
      const m = await mod(w);
      for (const code of ['unreadable', 'document_mismatch', 'name_mismatch', 'expired_document', 'document_not_accepted', 'suspected_fraud', 'other']) {
        await w.asService();
        const me = await individual(w);
        const row = await submittedRow(w, me, fakeDeps());
        await w.asUser(m.id);
        expect((await rejectVerification(w.tx, m.actor, { id: row.id, reason_code: code, note: 'n' })).reason_code).toBe(code);
      }
    }));

  it('is for a moderator or admin only', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const row = await submittedRow(w, me, fakeDeps());
      const fin = await mod(w, 'finance');
      expect(await w.refusal(() => rejectVerification(w.tx, fin.actor, { id: row.id, reason_code: 'unreadable' }))).toBe('forbidden');
      const self = await w.asUser(me);
      expect(await w.refusal(() => rejectVerification(w.tx, self, { id: row.id, reason_code: 'unreadable' }))).toBe('forbidden');
    }));
});

d('revokeVerification', () => {
  it('removes the badge from the profile and from every listing card in the same transaction', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const listing = await w.listing(me, { status: 'active', photos: 1 });
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      await approveVerification(w.tx, m.actor, { id: row.id }, deps);

      // while approved: the profile, the listing card and the eligibility rule all say verified
      await w.asUser(me);
      expect((await getProfileBadges(w.tx, me)).trust).toEqual(['verified_owner', 'phone_verified']);
      expect((await getListingBadges(w.tx, { id: listing })).trust).toEqual(['verified_owner']);
      expect(await hasTrustBadge(w.tx, me)).toBe(true);
      await w.asService();
      expect((await w.one<{ trust_badges: string[] }>(`SELECT trust_badges FROM mobile_listings WHERE id = $1::uuid`, listing)).trust_badges).toEqual(['verified_owner']);

      // revoke and read in the SAME transaction, with nothing committed in between
      await w.asUser(m.id);
      const item = await revokeVerification(w.tx, m.actor, { id: row.id, reason_code: 'document_invalid', note: 'Registry says it was cancelled' });
      expect(item).toMatchObject({ status: 'revoked', reason_code: 'document_invalid', note: 'Registry says it was cancelled' });

      await w.asUser(me);
      expect((await getProfileBadges(w.tx, me)).trust).toEqual(['phone_verified']);
      expect((await getListingBadges(w.tx, { id: listing })).trust).toEqual([]);
      expect(await hasTrustBadge(w.tx, me)).toBe(false);
      await w.asService();
      expect((await w.one<{ trust_badges: string[] }>(`SELECT trust_badges FROM mobile_listings WHERE id = $1::uuid`, listing)).trust_badges).toEqual([]);
      expect((await w.one<{ trust_badges: string[] }>(`SELECT trust_badges FROM profile_badges WHERE profile_id = $1::uuid`, me)).trust_badges).toEqual(['phone_verified']);
      // the listing itself is untouched
      expect((await w.one<{ status: string }>(`SELECT status FROM listings WHERE id = $1::uuid`, listing)).status).toBe('active');
    }));

  it('writes who revoked it, the reason, an audit row and the lister\'s notice', () =>
    inWorld(async (w) => {
      const me = await agency(w);
      const row = await submittedRow(w, me, fakeDeps(), { kind: 'business_license' });
      const deps = fakeDeps(new Set(row.keys));
      const m = await mod(w);
      await approveVerification(w.tx, m.actor, { id: row.id }, deps);
      await revokeVerification(w.tx, m.actor, { id: row.id, reason_code: 'licence_lapsed' });
      await w.asService();
      const r = await w.one<{ revoked_by: string; revoked_at: Date; reason_code: string; reviewed_by: string }>(
        `SELECT revoked_by, revoked_at, reason_code, reviewed_by FROM verifications WHERE id = $1::uuid`, row.id);
      expect(r).toMatchObject({ revoked_by: m.id, reason_code: 'licence_lapsed', reviewed_by: m.id });
      expect(r.revoked_at).toBeInstanceOf(Date);
      expect((await notices(w, me)).map((n) => n.key)).toEqual(['verification.approved', 'verification.revoked']);
      expect(await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'verification_revoked' AND entity_id = $1::uuid`, row.id)).toHaveLength(1);
    }));

  it.each([
    ['no reason', { reason_code: '' }, 'invalid_reason'],
    ['a rejection reason', { reason_code: 'unreadable' }, 'invalid_reason'],
    ['a system reason', { reason_code: 'expired' }, 'invalid_reason'],
    ['other without a note', { reason_code: 'other' }, 'note_required'],
  ] as const)('refuses %s', (_n, input, code) =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      await approveVerification(w.tx, m.actor, { id: row.id }, deps);
      expect(await w.refusal(() => revokeVerification(w.tx, m.actor, { id: row.id, ...input }))).toBe(code);
    }));

  it('only an approved row can be revoked (invalid_status), and only by staff', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const m = await mod(w);
      expect(await w.refusal(() => revokeVerification(w.tx, m.actor, { id: row.id, reason_code: 'document_invalid' }))).toBe('invalid_status');
      await approveVerification(w.tx, m.actor, { id: row.id }, deps);
      const self = await w.asUser(me);
      expect(await w.refusal(() => revokeVerification(w.tx, self, { id: row.id, reason_code: 'requested_by_user' }))).toBe('forbidden');
      await w.asService();
      const fin = await mod(w, 'finance');
      expect(await w.refusal(() => revokeVerification(w.tx, fin.actor, { id: row.id, reason_code: 'document_invalid' }))).toBe('forbidden');
      await w.asUser(m.id);
      await revokeVerification(w.tx, m.actor, { id: row.id, reason_code: 'details_changed' });
      expect(await w.refusal(() => revokeVerification(w.tx, m.actor, { id: row.id, reason_code: 'details_changed' }))).toBe('invalid_status');
    }));

  it('after a revocation a fresh submission can earn the badge again', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const first = await submittedRow(w, me, deps);
      const m = await mod(w);
      await approveVerification(w.tx, m.actor, { id: first.id }, deps);
      await revokeVerification(w.tx, m.actor, { id: first.id, reason_code: 'requested_by_user' });
      await w.asService();
      const again = await submittedRow(w, me, deps);
      await w.asUser(m.id);
      await approveVerification(w.tx, m.actor, { id: again.id }, deps);
      await w.asUser(me);
      expect(await getTrustBadges(w.tx, me)).toEqual(['verified_owner', 'phone_verified']);
    }));
});

d('the status guard behind the doors', () => {
  let tx: PgTx;
  beforeAll(async () => {
    tx = await openRolledBackTx();
  });
  afterAll(() => closeRolledBackTx(tx));

  it.each([
    ['submitted', 'approved'],
    ['submitted', 'rejected'],
    ['approved', 'revoked'],
    ['submitted', 'revoked'],
    ['approved', 'submitted'],
    ['rejected', 'approved'],
    ['revoked', 'approved'],
    ['rejected', 'submitted'],
  ])('%s -> %s', async (from, to) => {
    const profile = await id(tx, `INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T', 'user', 'active') RETURNING id`);
    await assertTransitionGuarded(tx, 'verifications', from, to, (status) =>
      id(tx, `INSERT INTO verifications (profile_id, kind, status) VALUES ($1, 'identity', $2::"VerificationStatus") RETURNING id`, [profile, status]));
  });

  it('is exactly submitted -> approved | rejected and approved -> revoked, in enforce mode', () =>
    inWorld(async (w) => {
      const edges = await w.rows<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'verification' ORDER BY 1, 2`);
      expect(edges).toEqual([{ f: 'approved', t: 'revoked' }, { f: 'submitted', t: 'approved' }, { f: 'submitted', t: 'rejected' }]);
      expect((await w.one<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'verification'`)).mode).toBe('enforce');
    }));

  it('refuses a bare UPDATE of the status, even from the service role', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const row = await submittedRow(w, me, fakeDeps());
      expect(await w.refusal(() => w.rows(`UPDATE verifications SET status = 'approved' WHERE id = $1::uuid`, row.id))).toContain('illegal_transition');
    }));

  it('gives `authenticated` no way to run the system functions', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      await w.asUser(me);
      for (const sql of [
        `SELECT public._record_phone_verification('${me}'::uuid, '+251911000000')`,
        `SELECT public._expire_verifications()`,
        `SELECT public._remind_verification_expiry()`,
        `SELECT public._refresh_profile_activity_stats()`,
      ]) {
        expect(await w.refusal(() => w.rows(sql)), sql).toContain('permission denied');
      }
    }));
});

d('the staff queue', () => {
  it('lists waiting documents oldest first with the lister, the agency and how the names compare', () =>
    inWorld(async (w) => {
      const person = await individual(w, 'Abebe Kebede Tadesse');
      const biz = await agency(w, 'Habesha Homes Real Estate');
      const deps = fakeDeps();
      const older = await submittedRow(w, person, deps, { name: 'Kebede Abebe' });
      const newer = await submittedRow(w, biz, deps, { kind: 'business_license', name: 'Habesha Homes Real Estate PLC' });
      await w.rows(`UPDATE verifications SET created_at = now() - interval '3 days' WHERE id = $1::uuid`, older.id);
      const m = await mod(w);
      const q = await listVerificationQueue(w.tx, m.actor, { tab: 'pending' });
      const mine = q.rows.filter((r) => [older.id, newer.id].includes(r.verification_id));
      expect(mine.map((r) => r.verification_id)).toEqual([older.id, newer.id]);
      expect(mine[0]).toMatchObject({ kind: 'identity', profile_name: 'Abebe Kebede Tadesse', name_on_document: 'Kebede Abebe', name_match: 'partial', evidence_count: 2, resubmission: false });
      expect(mine[1]).toMatchObject({ kind: 'business_license', agency_name: 'Habesha Homes Real Estate', name_match: 'match' });
      expect(q.total).toBeGreaterThanOrEqual(2);
    }));

  it('shows the tabs, the counts, the kind filter and a resubmission', () =>
    inWorld(async (w) => {
      const person = await individual(w);
      const deps = fakeDeps();
      await w.rows(`INSERT INTO verifications (profile_id, kind, status, reason_code, created_at) VALUES ($1::uuid, 'identity', 'rejected', 'unreadable', now() - interval '5 days')`, person);
      const second = await submittedRow(w, person, deps);
      const soon = await individual(w);
      const soonRow = await approvedRow(w, soon, 'business_license', dayFromNow(10));
      const far = await individual(w);
      await approvedRow(w, far, 'identity', dayFromNow(200));
      const m = await mod(w);
      const before = await getVerificationCounts(w.tx, m.actor);
      expect(before.pending).toBeGreaterThanOrEqual(1);
      const pending = await listVerificationQueue(w.tx, m.actor, { tab: 'pending' });
      expect(pending.rows.find((r) => r.verification_id === second.id)?.resubmission).toBe(true);
      const rejected = await listVerificationQueue(w.tx, m.actor, { tab: 'rejected' });
      expect(rejected.rows.some((r) => r.profile_id === person && r.reason_code === 'unreadable')).toBe(true);
      const expiring = await listVerificationQueue(w.tx, m.actor, { tab: 'expiring' });
      expect(expiring.rows.some((r) => r.verification_id === soonRow)).toBe(true);
      expect(expiring.rows.every((r) => r.expires_on !== null && r.expires_on <= dayFromNow(30))).toBe(true);
      const licences = await listVerificationQueue(w.tx, m.actor, { tab: 'approved', kind: 'business_license' });
      expect(licences.rows.every((r) => r.kind === 'business_license')).toBe(true);
      // phone rows are never in a queue
      for (const tab of ['pending', 'approved', 'rejected', 'revoked', 'expiring'] as const) {
        expect((await listVerificationQueue(w.tx, m.actor, { tab })).rows.every((r) => r.kind !== 'phone')).toBe(true);
      }
    }));

  it('pages', () =>
    inWorld(async (w) => {
      const deps = fakeDeps();
      for (let i = 0; i < 27; i++) await submittedRow(w, await individual(w), deps);
      const m = await mod(w);
      const one = await listVerificationQueue(w.tx, m.actor, { tab: 'pending', page: 1 });
      const two = await listVerificationQueue(w.tx, m.actor, { tab: 'pending', page: 2 });
      expect(one.rows).toHaveLength(25);
      expect(two.rows.length).toBeGreaterThanOrEqual(2);
      expect(one.total).toBeGreaterThanOrEqual(27);
      expect(new Set([...one.rows, ...two.rows].map((r) => r.verification_id)).size).toBe(one.rows.length + two.rows.length);
    }));

  it('is closed to a lister, to finance and to a guest, in the matrix and in every SQL function', () =>
    inWorld(async (w) => {
      const lister = await w.asUser(await individual(w));
      expect(await w.refusal(() => listVerificationQueue(w.tx, lister, { tab: 'pending' }))).toBe('forbidden');
      expect(await w.refusal(() => getVerificationCounts(w.tx, lister))).toBe('forbidden');
      for (const sql of [
        `SELECT * FROM public.verification_queue('pending')`,
        `SELECT * FROM public.verification_tab_counts()`,
        `SELECT * FROM public.verification_subject('00000000-0000-4000-8000-000000000001'::uuid)`,
      ]) {
        expect(await w.refusal(() => w.rows(sql)), sql).toContain('forbidden');
      }
      await w.asService();
      const fin = await mod(w, 'finance');
      expect(await w.refusal(() => listVerificationQueue(w.tx, fin.actor, { tab: 'pending' }))).toBe('forbidden');
      expect(await w.refusal(() => w.rows(`SELECT * FROM public.verification_queue('pending')`))).toContain('forbidden');
      await w.asService();
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public.verification_queue('pending')`))).toContain('permission denied');
    }));

  it('refuses an unknown tab or kind', () =>
    inWorld(async (w) => {
      const m = await mod(w);
      expect(await w.refusal(() => listVerificationQueue(w.tx, m.actor, { tab: 'everything' as never }))).toBe('invalid_input');
      expect(await w.refusal(() => w.rows(`SELECT * FROM public.verification_queue('pending', 'phone')`))).toContain('invalid_input');
    }));
});

d('the detail view', () => {
  it('gives the document, the person, the agency, their history and the evidence links', () =>
    inWorld(async (w) => {
      const me = await agency(w, 'Habesha Homes Real Estate');
      await w.rows(`UPDATE agency_profiles SET license_number = 'AA/1/001' WHERE profile_id = $1::uuid`, me);
      await w.listing(me, { status: 'active' });
      await w.rows(`INSERT INTO verifications (profile_id, kind, status, reason_code, note, created_at) VALUES ($1::uuid, 'business_license', 'rejected', 'unreadable', 'blurred', now() - interval '9 days')`, me);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps, { kind: 'business_license', name: 'Habesha Homes Real Estate' });
      deps.present.delete(row.keys[1]!);
      const m = await mod(w);
      const detail = await getVerificationDetail(w.tx, m.actor, { id: row.id }, deps);
      expect(detail.verification).toMatchObject({ id: row.id, kind: 'business_license', status: 'submitted', document_no: 'ET-123456' });
      expect(detail.subject).toMatchObject({
        profile_id: me, full_name: 'Agency Owner', account_type: 'agency', agency_name: 'Habesha Homes Real Estate',
        agency_license_number: 'AA/1/001', phone_verified: true, listings_live: 1,
      });
      expect(detail.subject.trust_badges).toEqual(['phone_verified']);
      expect(detail.name_match).toBe('match');
      expect(detail.history.map((h) => h.status).sort()).toEqual(['approved', 'rejected', 'submitted']);
      expect(detail.evidence).toEqual([
        { key: row.keys[0], url: `https://r2.test/get/${row.keys[0]}`, present: true, type: 'image' },
        { key: row.keys[1], url: `https://r2.test/get/${row.keys[1]}`, present: false, type: 'image' },
      ]);
    }));

  it('is closed to listers and finance, and a missing id is not found', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const fin = await mod(w, 'finance');
      expect(await w.refusal(() => getVerificationDetail(w.tx, fin.actor, { id: row.id }, deps))).toBe('forbidden');
      const lister = await w.asUser(me);
      expect(await w.refusal(() => getVerificationDetail(w.tx, lister, { id: row.id }, deps))).toBe('forbidden');
      await w.asService();
      const m = await mod(w);
      expect(await w.refusal(() => getVerificationDetail(w.tx, m.actor, { id: '00000000-0000-4000-8000-000000000999' }, deps))).toBe('verification_not_found');
    }));
});

d('getEvidenceLinks', () => {
  it('signs the evidence for its owner and for a moderator, and for nobody else', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      const owner = await w.asUser(me);
      expect((await getEvidenceLinks(w.tx, owner, { id: row.id }, deps)).map((l) => l.key)).toEqual(row.keys);
      await w.asService();
      const m = await mod(w);
      expect(await getEvidenceLinks(w.tx, m.actor, { id: row.id }, deps)).toHaveLength(2);
      await w.asService();
      const stranger = await w.asUser(await individual(w));
      expect(await w.refusal(() => getEvidenceLinks(w.tx, stranger, { id: row.id }, deps))).toBe('verification_not_found');
      await w.asService();
      const fin = await mod(w, 'finance');
      // finance cannot read verification rows at all, so for them it is simply not there
      expect(await w.refusal(() => getEvidenceLinks(w.tx, fin.actor, { id: row.id }, deps))).toBe('verification_not_found');
    }));

  it('says so when a file is gone, and gives no url when it cannot be signed', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const deps = fakeDeps();
      const row = await submittedRow(w, me, deps);
      deps.present.clear();
      const owner = await w.asUser(me);
      const links = await getEvidenceLinks(w.tx, owner, { id: row.id }, { ...deps, presignGet: async () => null });
      expect(links.every((l) => !l.present && l.url === null)).toBe(true);
    }));
});
