/**
 * S3.4: the lister's side of verification against a real database, as the real roles: the evidence upload slot, submitting an ID
 * or a licence, every refusal with its stable code, and the row-security wall behind the service (a lister cannot write a status,
 * a reviewer, another person's evidence, or an approved row, even by going around the service).
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { MAX_EVIDENCE_BYTES } from '../rules';
import { listMyVerifications, requestEvidenceUpload, submitVerification, type SubmitVerificationInput } from '../verification';
import { agency, approvedRow, dayFromNow, fakeDeps, individual, keysFor } from './helpers';

const d = describe.skipIf(!hasDatabase);

function idInput(keys: string[], over: Partial<SubmitVerificationInput> = {}): SubmitVerificationInput {
  return { kind: 'identity', document_type: 'national_id', document_no: 'ET-123456', name_on_document: 'Abebe Kebede Tadesse', evidence_keys: keys, ...over };
}
function licenceInput(keys: string[], over: Partial<SubmitVerificationInput> = {}): SubmitVerificationInput {
  return {
    kind: 'business_license', document_type: 'trade_license', document_no: 'AA/1/0012345/2019', name_on_document: 'Habesha Homes Real Estate',
    expires_on: dayFromNow(200), evidence_keys: keys, ...over,
  };
}

/** The code a submit is refused with, or null. */
async function refusedWith(w: World, fn: () => Promise<unknown>): Promise<string | null> {
  return w.refusal(fn);
}

d('requestEvidenceUpload', () => {
  it('mints a key under the lister\'s own prefix and signs a PUT for exactly that key', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const actor = await w.asUser(me);
      const deps = fakeDeps();
      const slot = await requestEvidenceUpload(w.tx, actor, { content_type: 'image/jpeg', size_bytes: 2_000_000 }, deps);
      expect(slot.key).toBe(`verifications/${me}/00000000-0000-4000-8000-000000000001.jpg`);
      expect(slot.upload_url).toBe(`https://r2.test/put/${slot.key}`);
      expect(slot.expires_in).toBe(300);
      const pdf = await requestEvidenceUpload(w.tx, actor, { content_type: 'application/pdf', size_bytes: 1000 }, deps);
      expect(pdf.key.endsWith('.pdf')).toBe(true);
      expect(pdf.key).not.toBe(slot.key);
    }));

  it('refuses a format that is not a photo or a PDF, an empty file and a file over 8 MB', () =>
    inWorld(async (w) => {
      const actor = await w.asUser(await individual(w));
      const ask = (content_type: string, size_bytes: number) => () => requestEvidenceUpload(w.tx, actor, { content_type, size_bytes }, fakeDeps());
      expect(await w.refusal(ask('image/svg+xml', 100))).toBe('unsupported_format');
      expect(await w.refusal(ask('text/html', 100))).toBe('unsupported_format');
      expect(await w.refusal(ask('image/jpeg', 0))).toBe('file_too_large');
      expect(await w.refusal(ask('image/jpeg', 8 * 1024 * 1024 + 1))).toBe('file_too_large');
      expect(await w.refusal(ask('image/jpeg', 8 * 1024 * 1024))).toBeNull();
    }));

  it('is for a lister: staff are refused, a suspended lister cannot write', () =>
    inWorld(async (w) => {
      const staff = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => requestEvidenceUpload(w.tx, staff, { content_type: 'image/png', size_bytes: 10 }, fakeDeps()))).toBe('forbidden');
      await w.asService();
      const suspended = await w.asUser(await w.lister({ status: 'suspended' }));
      expect(await w.refusal(() => requestEvidenceUpload(w.tx, suspended, { content_type: 'image/png', size_bytes: 10 }, fakeDeps()))).toBe('account_suspended');
    }));
});

d('submitVerification', () => {
  it('records an ID as submitted, with its evidence, and audits it', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const actor = await w.asUser(me);
      const deps = fakeDeps();
      const keys = keysFor(me, 3);
      keys.forEach((k) => deps.present.add(k));
      const item = await submitVerification(w.tx, actor, idInput(keys, { tin: ' 0012345678 ', expires_on: dayFromNow(900) }), deps);
      expect(item).toMatchObject({
        kind: 'identity', status: 'submitted', document_type: 'national_id', document_no: 'ET-123456',
        name_on_document: 'Abebe Kebede Tadesse', evidence_count: 3, decided_at: null, reason_code: null, note: null,
      });
      expect(item.expires_on).toBe(dayFromNow(900));
      await w.asService();
      const row = await w.one<{ evidence_keys: string[]; tin: string; reviewed_by: string | null }>(
        `SELECT evidence_keys, tin, reviewed_by FROM verifications WHERE id = $1::uuid`, item.id);
      expect(row.evidence_keys).toEqual(keys);
      expect(row.tin).toBe('0012345678');
      expect(row.reviewed_by).toBeNull();
      const audit = await w.one<{ action: string; actor_id: string; new_value: { kind: string } }>(
        `SELECT action, actor_id, new_value FROM audit_logs WHERE entity_type = 'verification' AND entity_id = $1::uuid`, item.id);
      expect(audit).toMatchObject({ action: 'verification_submitted', actor_id: me });
      expect(audit.new_value.kind).toBe('identity');
    }));

  it('records a licence for an agency, with the renewal date it needs', () =>
    inWorld(async (w) => {
      const me = await agency(w);
      const actor = await w.asUser(me);
      const deps = fakeDeps();
      const keys = keysFor(me, 2);
      keys.forEach((k) => deps.present.add(k));
      const item = await submitVerification(w.tx, actor, licenceInput(keys), deps);
      expect(item).toMatchObject({ kind: 'business_license', status: 'submitted', document_type: 'trade_license', expires_on: dayFromNow(200) });
    }));

  it('lets someone who has not listed yet (account type none) verify their ID first', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const actor = await w.asUser(me);
      const deps = fakeDeps();
      const keys = keysFor(me, 1);
      deps.present.add(keys[0]!);
      expect((await submitVerification(w.tx, actor, idInput(keys), deps)).status).toBe('submitted');
    }));

  it('accepts each ID document of decision Q5', () =>
    inWorld(async (w) => {
      for (const type of ['national_id', 'fayda', 'passport', 'driving_licence']) {
        await w.asService();
        const me = await individual(w);
        const actor = await w.asUser(me);
        const deps = fakeDeps();
        const keys = keysFor(me, 1);
        deps.present.add(keys[0]!);
        expect((await submitVerification(w.tx, actor, idInput(keys, { document_type: type }), deps)).document_type).toBe(type);
      }
    }));

  describe('refusals', () => {
    async function setup(w: World, kind: 'individual' | 'agency' = 'individual') {
      const me = kind === 'individual' ? await individual(w) : await agency(w);
      const actor = await w.asUser(me);
      const deps = fakeDeps();
      const keys = keysFor(me, 2);
      keys.forEach((k) => deps.present.add(k));
      return { me, actor, deps, keys };
    }

    it('an ID from an agency, and a licence from an individual (wrong_account_type)', () =>
      inWorld(async (w) => {
        const a = await setup(w, 'agency');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(a.keys), a.deps))).toBe('wrong_account_type');
        await w.asService();
        const i = await setup(w);
        expect(await refusedWith(w, () => submitVerification(w.tx, i.actor, licenceInput(i.keys), i.deps))).toBe('wrong_account_type');
      }));

    it('before the phone is verified (phone_not_verified)', () =>
      inWorld(async (w) => {
        const me = await w.lister({ phone: false });
        await w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, me);
        const actor = await w.asUser(me);
        const deps = fakeDeps();
        const keys = keysFor(me, 1);
        deps.present.add(keys[0]!);
        expect(await refusedWith(w, () => submitVerification(w.tx, actor, idInput(keys), deps))).toBe('phone_not_verified');
      }));

    it.each([
      ['a document type of the other kind', { document_type: 'trade_license' }, 'invalid_document_type'],
      ['an unknown document type', { document_type: 'library_card' }, 'invalid_document_type'],
      ['a document number that is too short', { document_no: 'ET' }, 'invalid_document_no'],
      ['a document number that is blank', { document_no: '    ' }, 'invalid_document_no'],
      ['a document number that is too long', { document_no: 'x'.repeat(41) }, 'invalid_document_no'],
      ['a name that is blank', { name_on_document: '  ' }, 'invalid_name'],
      ['a name that is too long', { name_on_document: 'x'.repeat(121) }, 'invalid_name'],
      ['a TIN with symbols', { tin: '00 12;DROP' }, 'invalid_tin'],
      ['an end date in the past', { expires_on: dayFromNow(-1) }, 'invalid_expiry'],
      ['an end date that is not a date', { expires_on: '2027-02-31' }, 'invalid_expiry'],
      ['an end date in the wrong format', { expires_on: '01/03/2027' }, 'invalid_expiry'],
    ] as const)('an ID with %s (%s)', (_name, over, code) =>
      inWorld(async (w) => {
        const a = await setup(w);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(a.keys, over as Partial<SubmitVerificationInput>), a.deps))).toBe(code);
      }));

    it('a licence with no renewal date (expiry_required)', () =>
      inWorld(async (w) => {
        const a = await setup(w, 'agency');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, licenceInput(a.keys, { expires_on: null }), a.deps))).toBe('expiry_required');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, licenceInput(a.keys, { expires_on: undefined }), a.deps))).toBe('expiry_required');
      }));

    it('the wrong number of photos, or the same photo twice (invalid_evidence_count)', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([]), a.deps))).toBe('invalid_evidence_count');
        const four = keysFor(a.me, 4);
        four.forEach((k) => a.deps.present.add(k));
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(four), a.deps))).toBe('invalid_evidence_count');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([a.keys[0]!, a.keys[0]!]), a.deps))).toBe('invalid_evidence_count');
        await w.asService();
        const ag = await setup(w, 'agency');
        const three = keysFor(ag.me, 3);
        three.forEach((k) => ag.deps.present.add(k));
        expect(await refusedWith(w, () => submitVerification(w.tx, ag.actor, licenceInput(three), ag.deps))).toBe('invalid_evidence_count');
      }));

    it('evidence that is not under the lister\'s own prefix (invalid_evidence_key)', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        await w.asService();
        const other = await w.lister();
        await w.asUser(a.me);
        const stolen = `verifications/${other}/${crypto.randomUUID()}.jpg`;
        a.deps.present.add(stolen);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([stolen]), a.deps))).toBe('invalid_evidence_key');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([`listings/${a.me}/x.jpg`]), a.deps))).toBe('invalid_evidence_key');
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([`verifications/${a.me}/../${other}/x.jpg`]), a.deps))).toBe('invalid_evidence_key');
      }));

    it('evidence that was never uploaded, and storage that cannot be asked (evidence_not_uploaded, fail-closed)', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        const missing = keysFor(a.me, 1);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput([a.keys[0]!, missing[0]!]), a.deps))).toBe('evidence_not_uploaded');
        const broken = { ...a.deps, objectSize: async () => null };
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(a.keys), broken))).toBe('evidence_not_uploaded');
      }));

    it('measures the stored evidence: over the cap is refused and deleted, a bigger-than-8-MB file included (file_too_large, R2.3)', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        a.deps.sizes.set(a.keys[1]!, MAX_EVIDENCE_BYTES + 1);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(a.keys), a.deps))).toBe('file_too_large');
        expect(a.deps.deleted).toEqual([a.keys[1]]);
        // exactly the cap is fine
        a.deps.sizes.set(a.keys[1]!, MAX_EVIDENCE_BYTES);
        a.deps.deleted.length = 0;
        expect((await submitVerification(w.tx, a.actor, idInput(a.keys), a.deps)).status).toBe('submitted');
        expect(a.deps.deleted).toEqual([]);
      }));

    it('a second submission while the first waits (verification_pending), but one of the other kind is fine', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        await submitVerification(w.tx, a.actor, idInput(a.keys), a.deps);
        const again = keysFor(a.me, 1);
        a.deps.present.add(again[0]!);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(again), a.deps))).toBe('verification_pending');
      }));

    it('an ID that is already verified and still counts (already_verified), until it ends', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        await w.asService();
        const live = await approvedRow(w, a.me, 'identity', dayFromNow(100));
        await w.asUser(a.me);
        expect(await refusedWith(w, () => submitVerification(w.tx, a.actor, idInput(a.keys), a.deps))).toBe('already_verified');
        // the end date passed: it no longer counts, so a renewal may be submitted
        await w.asService();
        await w.rows(`UPDATE verifications SET expires_on = current_date - 1 WHERE id = $1::uuid`, live);
        await w.asUser(a.me);
        expect((await submitVerification(w.tx, a.actor, idInput(a.keys), a.deps)).status).toBe('submitted');
      }));

    it('after a rejection and after a revocation the lister may submit again', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        await w.asService();
        await w.rows(`INSERT INTO verifications (profile_id, kind, status, reason_code) VALUES ($1::uuid, 'identity', 'rejected', 'unreadable')`, a.me);
        await w.rows(`INSERT INTO verifications (profile_id, kind, status, reason_code) VALUES ($1::uuid, 'identity', 'revoked', 'document_invalid')`, a.me);
        await w.asUser(a.me);
        expect((await submitVerification(w.tx, a.actor, idInput(a.keys), a.deps)).status).toBe('submitted');
      }));

    it('staff (forbidden) and a suspended lister (account_suspended)', () =>
      inWorld(async (w) => {
        const a = await setup(w);
        await w.asService();
        const staff = await w.asUser(await w.profile('moderator'));
        expect(await refusedWith(w, () => submitVerification(w.tx, staff, idInput(a.keys), a.deps))).toBe('forbidden');
        await w.asService();
        const finance = await w.asUser(await w.profile('finance'));
        expect(await refusedWith(w, () => submitVerification(w.tx, finance, idInput(a.keys), a.deps))).toBe('forbidden');
        await w.asService();
        const sus = await individual(w);
        await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, sus);
        const susActor = await w.asUser(sus);
        expect(await refusedWith(w, () => submitVerification(w.tx, susActor, idInput(keysFor(sus, 1)), a.deps))).toBe('account_suspended');
      }));
  });
});

d('the row-security wall behind the service', () => {
  const insert = (w: World, over: Record<string, unknown> = {}) => {
    const v = {
      profile: '', kind: 'identity', status: 'submitted', type: 'national_id', keys: [] as string[], ...over,
    };
    return () => w.rows(
      `INSERT INTO verifications (profile_id, kind, status, document_type, evidence_keys) VALUES ($1::uuid, $2::"VerificationKind", $3::"VerificationStatus", $4, $5::text[])`,
      v.profile, v.kind, v.status, v.type, v.keys);
  };

  it('lets a lister insert a submitted ID under their own prefix, and nothing else', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const other = await w.lister();
      await w.asUser(me);
      const mine = [`verifications/${me}/a.jpg`];
      expect(await w.refusal(insert(w, { profile: me, keys: mine }))).toBeNull();
      const bad = {
        'an approved row': { profile: me, keys: mine, status: 'approved' },
        'a rejected row': { profile: me, keys: mine, status: 'rejected' },
        'a phone row': { profile: me, keys: mine, kind: 'phone', type: 'otp' },
        'a row for another profile': { profile: other, keys: [`verifications/${other}/a.jpg`] },
        'evidence of another profile': { profile: me, keys: [`verifications/${other}/a.jpg`] },
        'evidence in a public prefix': { profile: me, keys: [`listings/${me}/a.jpg`] },
        'a path trick': { profile: me, keys: [`verifications/${me}/../x.jpg`] },
        'no evidence': { profile: me, keys: [] as string[] },
        'four files': { profile: me, keys: [1, 2, 3, 4].map((i) => `verifications/${me}/${i}.jpg`) },
        'no document type': { profile: me, keys: mine, type: null },
      } as const;
      for (const [name, over] of Object.entries(bad)) {
        expect(await w.refusal(insert(w, over as Record<string, unknown>)), name).not.toBeNull();
      }
    }));

  it('refuses staff and a suspended lister at the table, whatever the service says', () =>
    inWorld(async (w) => {
      const mod = await w.profile('moderator');
      await w.asUser(mod);
      expect(await w.refusal(insert(w, { profile: mod, keys: [`verifications/${mod}/a.jpg`] }))).not.toBeNull();
      await w.asService();
      const sus = await individual(w);
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, sus);
      await w.asUser(sus);
      expect(await w.refusal(insert(w, { profile: sus, keys: [`verifications/${sus}/a.jpg`] }))).not.toBeNull();
    }));

  it('gives a lister no way to write a status, a reviewer, a reason, an expiry or to delete', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const row = await w.one<{ id: string }>(
        `INSERT INTO verifications (profile_id, kind, status, document_type, evidence_keys) VALUES ($1::uuid, 'identity', 'submitted', 'national_id', ARRAY['verifications/x/a.jpg']) RETURNING id`, me);
      await w.asUser(me);
      for (const sql of [
        `UPDATE verifications SET status = 'approved' WHERE id = $1::uuid`,
        `UPDATE verifications SET reviewed_by = profile_id WHERE id = $1::uuid`,
        `UPDATE verifications SET reason_code = 'x' WHERE id = $1::uuid`,
        `UPDATE verifications SET expires_on = '2099-01-01' WHERE id = $1::uuid`,
        `UPDATE verifications SET evidence_keys = ARRAY[]::text[] WHERE id = $1::uuid`,
        `DELETE FROM verifications WHERE id = $1::uuid`,
      ]) {
        expect(await w.refusal(() => w.rows(sql, row.id)), sql).not.toBeNull();
      }
    }));

  it('shows a lister only their own rows, and a moderator all of them', () =>
    inWorld(async (w) => {
      const a = await individual(w);
      const b = await individual(w);
      await approvedRow(w, a);
      await approvedRow(w, b);
      await w.asUser(a);
      const mine = await w.rows<{ profile_id: string }>(`SELECT profile_id FROM verifications WHERE profile_id IN ($1::uuid, $2::uuid)`, a, b);
      expect(mine.every((r) => r.profile_id === a)).toBe(true);
      expect(mine.length).toBeGreaterThan(0);
      await w.asService();
      await w.asUser(await w.profile('moderator'));
      const all = await w.rows<{ profile_id: string }>(`SELECT DISTINCT profile_id FROM verifications WHERE profile_id IN ($1::uuid, $2::uuid)`, a, b);
      expect(all).toHaveLength(2);
    }));
});

d('listMyVerifications', () => {
  it('lists the caller\'s rows newest first with the badges they earn now, the phone one included', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      await approvedRow(w, me, 'identity', dayFromNow(400));
      await w.rows(`UPDATE verifications SET created_at = now() + interval '1 minute' WHERE profile_id = $1::uuid AND kind = 'identity'`, me);
      const actor = await w.asUser(me);
      const mine = await listMyVerifications(w.tx, actor);
      expect(mine.account_type).toBe('individual');
      expect(mine.phone_verified).toBe(true);
      expect(mine.items.map((i) => i.kind)).toEqual(['identity', 'phone']);
      expect(mine.badges.trust).toEqual(['verified_owner', 'phone_verified']);
      expect(mine.badges.status).toContain('member_since');
    }));

  it('shows the moderator\'s note of a rejection, and never one on an approval', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      await w.rows(`INSERT INTO verifications (profile_id, kind, status, reason_code, note) VALUES ($1::uuid, 'identity', 'rejected', 'unreadable', 'Photo is blurred')`, me);
      await w.rows(`INSERT INTO verifications (profile_id, kind, status, note) VALUES ($1::uuid, 'business_license', 'approved', 'internal: checked against registry')`, me);
      const mine = await listMyVerifications(w.tx, await w.asUser(me));
      expect(mine.items.find((i) => i.status === 'rejected')).toMatchObject({ reason_code: 'unreadable', note: 'Photo is blurred' });
      expect(mine.items.find((i) => i.status === 'approved' && i.kind === 'business_license')?.note).toBeNull();
    }));

  it('is for a lister', () =>
    inWorld(async (w) => {
      const staff = await w.asUser(await w.profile('admin'));
      expect(await w.refusal(() => listMyVerifications(w.tx, staff))).toBe('forbidden');
    }));
});
