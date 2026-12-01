/**
 * S3.1: every door of the listing transition table (spec `listing-lifecycle.md` §1), against a real database, as the real
 * roles: each runs as `authenticated` with the caller's claims, so row security, column grants and the status guard are all in
 * play. For each door: it works from its legal state for the right actor; a stranger cannot see the row (`not_found`); the
 * wrong role is `forbidden`; a suspended lister is `account_suspended`; the wrong state is `invalid_status`; and the
 * side effects the table lists are on the row afterwards.
 */
import { describe, expect, it } from 'vitest';

import { transitionListings } from '../../../listing-transition';
import type { Actor } from '../../../core/permissions';
import {
  approveListing,
  archiveListing,
  cancelSubmission,
  markClosed,
  markUnderOffer,
  onOrderConfirmed,
  pauseListing,
  rejectListing,
  removeListing,
  renewListing,
  reopenListing,
  resumeListing,
  submitListing,
  type DoorResult,
} from '../transitions';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

type Call = (w: World, actor: Actor, id: string) => Promise<DoorResult>;

interface LifecycleDoor {
  name: string;
  key: string;
  /** Who walks through it. */
  by: 'lister' | 'moderator';
  from: string;
  to: string;
  call: Call;
  /** Listing fixture options for the legal state. */
  fixture?: Parameters<World['listing']>[1];
  /** A state it must refuse. */
  wrong: string;
}

const DOORS: LifecycleDoor[] = [
  { name: 'submitListing', key: 'listing.submit', by: 'lister', from: 'draft', to: 'pending_review', wrong: 'active',
    fixture: { photos: 3 }, call: (w, a, id) => submitListing(w.tx, a, { id }) },
  { name: 'submitListing (resubmit)', key: 'listing.submit', by: 'lister', from: 'rejected', to: 'pending_review', wrong: 'paused',
    fixture: { photos: 3 }, call: (w, a, id) => submitListing(w.tx, a, { id }) },
  { name: 'cancelSubmission', key: 'listing.submit', by: 'lister', from: 'pending_payment', to: 'draft', wrong: 'draft',
    call: (w, a, id) => cancelSubmission(w.tx, a, { id }) },
  { name: 'pauseListing', key: 'listing.pause', by: 'lister', from: 'active', to: 'paused', wrong: 'draft',
    call: (w, a, id) => pauseListing(w.tx, a, { id }) },
  { name: 'resumeListing', key: 'listing.resume', by: 'lister', from: 'paused', to: 'active', wrong: 'active',
    call: (w, a, id) => resumeListing(w.tx, a, { id }) },
  { name: 'markClosed (rented)', key: 'listing.mark_rented_sold', by: 'lister', from: 'active', to: 'rented', wrong: 'paused',
    call: (w, a, id) => markClosed(w.tx, a, { id, outcome: 'rented' }) },
  { name: 'markClosed (from under_offer)', key: 'listing.mark_rented_sold', by: 'lister', from: 'under_offer', to: 'rented', wrong: 'expired',
    call: (w, a, id) => markClosed(w.tx, a, { id, outcome: 'rented' }) },
  { name: 'markClosed (sold)', key: 'listing.mark_rented_sold', by: 'lister', from: 'active', to: 'sold', wrong: 'rejected',
    fixture: { purpose: 'sale' }, call: (w, a, id) => markClosed(w.tx, a, { id, outcome: 'sold' }) },
  { name: 'reopenListing', key: 'listing.reopen', by: 'lister', from: 'under_offer', to: 'active', wrong: 'active',
    call: (w, a, id) => reopenListing(w.tx, a, { id }) },
  { name: 'renewListing (unchanged: straight to active)', key: 'listing.renew', by: 'lister', from: 'expired', to: 'active', wrong: 'active',
    call: (w, a, id) => renewListing(w.tx, a, { id }) },
  { name: 'renewListing (edited: back to review)', key: 'listing.renew', by: 'lister', from: 'expired', to: 'pending_review', wrong: 'paused',
    fixture: { reviewed: false }, call: (w, a, id) => renewListing(w.tx, a, { id }) },
  { name: 'archiveListing', key: 'listing.archive', by: 'lister', from: 'paused', to: 'archived', wrong: 'rented',
    call: (w, a, id) => archiveListing(w.tx, a, { id }) },
  { name: 'approveListing', key: 'listing.approve', by: 'moderator', from: 'pending_review', to: 'active', wrong: 'draft',
    call: (w, a, id) => approveListing(w.tx, a, { id }) },
  { name: 'rejectListing', key: 'listing.reject', by: 'moderator', from: 'pending_review', to: 'rejected', wrong: 'active',
    call: (w, a, id) => rejectListing(w.tx, a, { id, reason_code: 'poor_photos' }) },
  { name: 'removeListing', key: 'listing.remove', by: 'moderator', from: 'active', to: 'removed', wrong: 'rented',
    call: (w, a, id) => removeListing(w.tx, a, { id, reason: 'Misleading photos.' }) },
];

d('every door: allow, and the four ways to be refused', () => {
  for (const door of DOORS) {
    describe(`${door.name}  (${door.from} -> ${door.to}, ${door.key})`, () => {
      it('allows the right actor from the legal state', () =>
        inWorld(async (w) => {
          const owner = await w.lister();
          const mod = door.by === 'moderator' ? await w.profile('moderator') : null;
          const id = await w.listing(owner, { status: door.from, ...door.fixture });
          const actor = await w.asUser(mod ?? owner);
          const result = await door.call(w, actor, id);
          expect(result.status).toBe(door.to);
          await w.asService();
          expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status).toBe(door.to);
        }));

      it('an admin may do what a moderator does, and only those doors', () =>
        inWorld(async (w) => {
          if (door.by !== 'moderator') return;
          const owner = await w.lister();
          const id = await w.listing(owner, { status: door.from, ...door.fixture });
          const actor = await w.asUser(await w.profile('admin'));
          expect((await door.call(w, actor, id)).status).toBe(door.to);
        }));

      it("refuses a stranger: the row is not theirs to see (not_found), and nothing changes", () =>
        inWorld(async (w) => {
          const owner = await w.lister();
          const id = await w.listing(owner, { status: door.from, ...door.fixture });
          const stranger = await w.asUser(await w.lister());
          expect(await w.refusal(() => door.call(w, stranger, id))).toBe('not_found');
          await w.asService();
          expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status).toBe(door.from);
        }));

      it('refuses the wrong role (forbidden)', () =>
        inWorld(async (w) => {
          const owner = await w.lister();
          const id = await w.listing(owner, { status: door.from, ...door.fixture });
          // a lister's door is closed to staff, a moderator's door to the lister, whose own row they can read
          const wrong = door.by === 'lister' ? await w.profile('moderator') : owner;
          const actor = await w.asUser(wrong);
          expect(await w.refusal(() => door.call(w, actor, id))).toBe('forbidden');
        }));

      it('refuses a listing in the wrong state (invalid_status)', () =>
        inWorld(async (w) => {
          const owner = await w.lister();
          const mod = door.by === 'moderator' ? await w.profile('moderator') : null;
          const id = await w.listing(owner, { status: door.wrong, ...door.fixture });
          const actor = await w.asUser(mod ?? owner);
          expect(await w.refusal(() => door.call(w, actor, id))).toBe('invalid_status');
        }));

      it('refuses a suspended lister (account_suspended); a moderator door has no suspended lister', () =>
        inWorld(async (w) => {
          if (door.by !== 'lister') return;
          const owner = await w.lister({ status: 'suspended' });
          const id = await w.listing(owner, { status: door.from, ...door.fixture });
          const actor = await w.asUser(owner);
          expect(await w.refusal(() => door.call(w, actor, id))).toBe('account_suspended');
        }));
    });
  }
});

d('side effects of the transition table', () => {
  it('approve: published_at, ranked_at, activated_at, expires_at = now + the slot, the reviewed hash and an audit row', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review', reviewed: false });
      const before = Date.now();
      const result = await approveListing(w.tx, await w.asUser(mod), { id });
      await w.asService();
      const row = await w.one<{ published_at: Date; ranked_at: Date; activated_at: Date; expires_at: Date; same: boolean }>(
        `SELECT published_at, ranked_at, activated_at, expires_at, reviewed_hash = public._listing_content_hash(l) AS same FROM listings l WHERE id = $1::uuid`, id);
      expect(row.published_at).toBeTruthy();
      expect(row.ranked_at).toBeTruthy();
      expect(row.activated_at).toBeTruthy();
      expect(row.same).toBe(true);
      expect(row.expires_at.getTime() - before).toBeGreaterThan(29.9 * 86_400_000);
      expect(row.expires_at.getTime() - before).toBeLessThan(30.1 * 86_400_000);
      expect(result.expires_at).toBe(row.expires_at.toISOString());
      const audit = await w.rows<{ action: string; actor_id: string }>(`SELECT action, actor_id FROM audit_logs WHERE entity_id = $1::uuid`, id);
      expect(audit).toEqual([{ action: 'listing_approved', actor_id: mod }]);
    }));

  it('a listing that was already published keeps its first published_at when it is approved again (renewal after review)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review', reviewed: false });
      await w.rows(`UPDATE listings SET published_at = '2026-01-01T00:00:00Z' WHERE id = $1::uuid`, id);
      await approveListing(w.tx, await w.asUser(mod), { id });
      await w.asService();
      const row = await w.one<{ published_at: Date }>(`SELECT published_at FROM listings WHERE id = $1::uuid`, id);
      expect(row.published_at.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    }));

  it('reject: the reason is stored and audited, resubmitting clears it', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review', photos: 3 });
      await rejectListing(w.tx, await w.asUser(mod), { id, reason_code: 'other', note: 'Photos show another house.' });
      await w.asService();
      expect((await w.one<{ r: string }>(`SELECT rejection_reason AS r FROM listings WHERE id = $1::uuid`, id)).r).toBe('other: Photos show another house.');
      expect((await w.rows<{ action: string }>(`SELECT action FROM audit_logs WHERE entity_id = $1::uuid`, id)).map((r) => r.action)).toEqual(['listing_rejected']);

      await submitListing(w.tx, await w.asUser(owner), { id });
      await w.asService();
      expect((await w.one<{ r: string | null }>(`SELECT rejection_reason AS r FROM listings WHERE id = $1::uuid`, id)).r).toBeNull();
    }));

  it('reject: a code outside the list is invalid_reason, and `other` needs a note', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'pending_review' });
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id, reason_code: 'because' }))).toBe('invalid_reason');
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id, reason_code: 'other' }))).toBe('reason_required');
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id, reason_code: 'other', note: '  ' }))).toBe('reason_required');
    }));

  it('remove: needs a reason, audits it with that reason, and works from every non-terminal state', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const modId = await w.profile('moderator');
      const states = ['draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'];
      const ids = await Promise.all(states.map((s) => w.listing(owner, { status: s })));
      const mod = await w.asUser(modId);
      expect(await w.refusal(() => removeListing(w.tx, mod, { id: ids[0]!, reason: '   ' }))).toBe('reason_required');
      for (const [i, from] of states.entries()) {
        expect((await removeListing(w.tx, mod, { id: ids[i]!, reason: 'Prohibited content.' })).status, from).toBe('removed');
      }
      await w.asService();
      const audit = await w.rows<{ note: string; actor_id: string }>(`SELECT note, actor_id FROM audit_logs WHERE action = 'listing_removed'`);
      expect(audit).toHaveLength(states.length);
      expect(audit.every((a) => a.note === 'Prohibited content.' && a.actor_id === modId)).toBe(true);
      const r = await w.one<{ r: string }>(`SELECT rejection_reason AS r FROM listings WHERE id = $1::uuid`, ids[3]!);
      expect(r.r).toBe('Prohibited content.');
    }));

  it('archive: the lister deleted it, so it is stamped archived and soft-deleted and drops out of their own list', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft' });
      const actor = await w.asUser(owner);
      const result = await archiveListing(w.tx, actor, { id });
      expect(result.status).toBe('archived');
      await w.asService();
      const row = await w.one<{ archived_at: Date | null; deleted_at: Date | null }>(`SELECT archived_at, deleted_at FROM listings WHERE id = $1::uuid`, id);
      expect(row.archived_at).toBeTruthy();
      expect(row.deleted_at).toBeTruthy();
    }));

  it('renew: unchanged content is dated again and re-ranked; an edit sends it to review', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const unchanged = await w.listing(owner, { status: 'expired', expiresAt: '2026-01-01T00:00:00Z' });
      const actor = await w.asUser(owner);
      const r = await renewListing(w.tx, actor, { id: unchanged });
      expect(r.status).toBe('active');
      expect(new Date(r.expires_at!).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
      await w.asService();
      expect((await w.one<{ n: boolean }>(`SELECT last_renewed_at IS NOT NULL AS n FROM listings WHERE id = $1::uuid`, unchanged)).n).toBe(true);

      const edited = await w.listing(owner, { status: 'expired', expiresAt: '2026-01-01T00:00:00Z' });
      await w.rows(`UPDATE listings SET title = 'A completely different title now' WHERE id = $1::uuid`, edited);
      const actor2 = await w.asUser(owner);
      expect((await renewListing(w.tx, actor2, { id: edited })).status).toBe('pending_review');
    }));

  it('renew and submit need a verified phone', () =>
    inWorld(async (w) => {
      const owner = await w.lister({ phone: false });
      const expired = await w.listing(owner, { status: 'expired' });
      const draft = await w.listing(owner, { status: 'draft', photos: 3 });
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => renewListing(w.tx, actor, { id: expired }))).toBe('phone_not_verified');
      expect(await w.refusal(() => submitListing(w.tx, actor, { id: draft }))).toBe('phone_not_verified');
    }));

  it('submit: the required-fields gate names what is missing', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', description: 'short', photos: 1 });
      const actor = await w.asUser(owner);
      let data: unknown;
      try {
        await submitListing(w.tx, actor, { id });
      } catch (e) {
        data = (e as { data?: unknown }).data;
      }
      expect(data).toEqual({ missing: ['description', 'photos'] });
    }));

  it('resume is refused once the slot has run out', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'paused', expiresAt: new Date(Date.now() - 1000).toISOString() });
      expect(await w.refusal(async () => resumeListing(w.tx, await w.asUser(owner), { id }))).toBe('invalid_status');
    }));

  it('markClosed: a rent listing cannot be closed as sold, nor a sale listing as rented', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const rent = await w.listing(owner, { status: 'active', purpose: 'rent' });
      const sale = await w.listing(owner, { status: 'active', purpose: 'sale' });
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => markClosed(w.tx, actor, { id: rent, outcome: 'sold' }))).toBe('invalid_outcome');
      expect(await w.refusal(() => markClosed(w.tx, actor, { id: sale, outcome: 'rented' }))).toBe('invalid_outcome');
    }));
});

d('system doors', () => {
  it('onOrderConfirmed moves pending_payment to pending_review, and finance may drive that one edge', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'pending_payment' });
      const finance = await w.profile('finance');
      await w.asUser(finance);
      expect((await onOrderConfirmed(w.tx, { id })).status).toBe('pending_review');
    }));

  it('onOrderConfirmed: a stranger cannot reach the row, and another state is invalid_status', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'pending_payment' });
      const active = await w.listing(owner, { status: 'active' });
      const stranger = await w.lister();
      await w.asUser(stranger);
      expect(await w.refusal(() => onOrderConfirmed(w.tx, { id }))).toBe('not_found');
      await w.asUser(owner);
      expect(await w.refusal(() => onOrderConfirmed(w.tx, { id: active }))).toBe('invalid_status');
    }));

  it('finance cannot use the door for any other edge (the SQL door refuses it)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' });
      const finance = await w.profile('finance');
      await w.asUser(finance);
      const msg = await w.refusal(() => w.rows(`SELECT public._move_listing($1::uuid, 'paused'::"ListingStatus")`, id));
      // finance has no read of an active listing at all, so the door finds nothing to move
      expect(msg).toMatch(/listing_not_found|forbidden/);
    }));

  it('markUnderOffer: active only; the lister (the one who accepts an offer) may drive it', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' });
      const paused = await w.listing(owner, { status: 'paused' });
      const stranger = await w.lister();
      await w.asUser(owner);
      expect(await w.refusal(() => markUnderOffer(w.tx, { id: paused }))).toBe('invalid_status');
      expect((await markUnderOffer(w.tx, { id })).status).toBe('under_offer');
      await w.asUser(stranger);
      expect(await w.refusal(() => markUnderOffer(w.tx, { id }))).toBe('not_found');
    }));

  it('expiry is the cron door (service role): active, paused and under_offer expire, others do not', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const ids = await Promise.all(['active', 'paused', 'under_offer'].map((s) => w.listing(owner, { status: s })));
      const draft = await w.listing(owner, { status: 'draft' });
      await w.asService();
      for (const [i, from] of (['active', 'paused', 'under_offer'] as const).entries()) {
        expect(await transitionListings(w.tx, [ids[i]!], 'expired', from)).toBe(1);
      }
      expect(await w.refusal(() => transitionListings(w.tx, [draft], 'expired', 'draft'))).toMatch(/illegal_transition/);
    }));
});
