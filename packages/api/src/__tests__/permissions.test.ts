/**
 * The v2 permission matrix (S1.6): one allow test and one deny test for every key, then the rules that apply
 * to all of them.
 *
 * Four layers:
 *
 * 1. **Structure**: every key has all five cells, and the legacy keys are gone.
 * 2. **One allow and one deny per key**, from an explicit table (`CASES`), so a key added without a case, or
 *    a case whose actor cannot satisfy its cell, fails here rather than shipping as a silent deny or allow.
 * 3. **Sweeps**: with the most permissive facts a resource can carry, every `✗` cell still denies (so staff
 *    never inherit a user cell, and no role inherits another's), and every other cell grants.
 * 4. **Named decisions**: status, separation of duties, the moderator's reach on staff, the error a denial
 *    carries. The rows a future edit is most likely to get wrong.
 *
 * Grant/deny parity with the document is `permissions-doc-parity.test.ts`.
 */

import { describe, it, expect } from 'vitest';

import {
  ACTIONS,
  COLUMNS,
  PERMISSION_MATRIX,
  PermissionDeniedError,
  actorFromProfile,
  assertCan,
  assertCouldAct,
  can,
  columnsFor,
  couldAct,
  denialReason,
  forbidden,
  isPermissionDenied,
  type Action,
  type Actor,
  type ActorRole,
  type ResourceScope,
} from '../core/permissions';

const ME = 'me-0000';
const OTHER = 'other-0000';

const actor = (role: ActorRole, over: Partial<Actor> = {}): Actor => ({ id: ME, role, status: 'active', ...over });
const U = actor('user');
const M = actor('moderator');
const F = actor('finance');
const A = actor('admin');

// ---------------------------------------------------------------------------
// 1. Structure
// ---------------------------------------------------------------------------

describe('structure', () => {
  it('has the 62 keys (the 52 of spec §3, `agency.manage` (S3.5), the two boost keys (S4.5), `subscription.manage` (S4.6), `conversation.read` (S5.1) and `notification.preferences` (S5.5) and `contact.preferences` and `account.own_data` (R2.4) and `account.delete` (R3.1) and `import.manage` (agent inventory import)), each with all five cells', () => {
    expect(ACTIONS).toHaveLength(62);
    for (const action of ACTIONS) {
      const def = PERMISSION_MATRIX[action];
      expect(Object.keys(def.cells).sort(), action).toEqual([...COLUMNS].sort());
      expect(def.label.length, action).toBeGreaterThan(0);
      expect(['read', 'write']).toContain(def.mode);
    }
  });

  it('carries no key of the v1 brokerage workflow', () => {
    const legacy = /^(customer|inquiry|requirement|shortlist|activity|follow_up|showing|calendar|agreement|agreement_code|reservation|reservation_conflict|lister_task|deal|finance|payout|variance|adjustment|boost|broker|broker_application|broker_integrity|commission|commission_rule|payment_account|geography|dispute|listing_report|owner_listing|subcity_profile|system_config|legacy|lease|document)\./;
    for (const action of ACTIONS) expect(action, action).not.toMatch(legacy);
    expect(ACTIONS).not.toContain('listing.edit');
    expect(ACTIONS).not.toContain('listing.review');
    expect(ACTIONS).not.toContain('user.manage');
  });

  it('evaluates both user columns for a user, and exactly one column for each staff role', () => {
    expect(columnsFor('user')).toEqual(['user_seeker', 'user_lister']);
    expect(columnsFor('moderator')).toEqual(['moderator']);
    expect(columnsFor('finance')).toEqual(['finance']);
    expect(columnsFor('admin')).toEqual(['admin']);
  });

  it('marks the eight read keys, and every other key a write', () => {
    const reads = ACTIONS.filter((a) => PERMISSION_MATRIX[a].mode === 'read').sort();
    expect(reads).toEqual(['account.delete', 'account.own_data', 'analytics.listing', 'audit.read', 'conversation.read', 'conversation.read_reported', 'invoice.read', 'report.revenue']);
  });

  it('denies a key that is not in the matrix', () => {
    expect(can(A, 'listing.fly' as Action)).toBe(false);
    expect(couldAct(A, 'listing.fly' as Action)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. One allow and one deny per key
// ---------------------------------------------------------------------------

interface Scenario {
  who: string;
  actor: Actor;
  resource?: ResourceScope;
}
interface Case {
  allow: Scenario;
  deny: Scenario;
}

/** A user acting on a listing somebody else owns. */
const seekerOnOther: Scenario = { who: 'a user on another user’s listing', actor: U, resource: { listingOwnerId: OTHER } };
/** A user acting on their own listing. */
const listerOnOwn: Scenario = { who: 'a user on their own listing', actor: U, resource: { listingOwnerId: ME } };
const seekerDeniedOnOwn: Scenario = { who: 'the lister, on their own listing', actor: U, resource: { listingOwnerId: ME } };
const listerDeniedOnOther: Scenario = { who: 'a user on another user’s listing', actor: U, resource: { listingOwnerId: OTHER } };
const staffOn = (a: Actor, resource: ResourceScope = {}): Scenario => ({ who: `${a.role}`, actor: a, resource });

const LISTER_OWN: Case = { allow: listerOnOwn, deny: listerDeniedOnOther };
const SEEKER_ONLY: Case = { allow: seekerOnOther, deny: seekerDeniedOnOwn };
const MOD_OR_ADMIN: Case = { allow: staffOn(M, { listingOwnerId: OTHER }), deny: { who: 'a user, even on their own listing', actor: U, resource: { listingOwnerId: ME } } };
const FIN_OR_ADMIN: Case = { allow: staffOn(F, { ownerId: OTHER }), deny: staffOn(M, { ownerId: OTHER }) };
const ADMIN_ONLY: Case = { allow: staffOn(A), deny: staffOn(F) };

const CASES: Record<Action, Case> = {
  'listing.create': { allow: { who: 'a user', actor: U }, deny: staffOn(M) },
  'listing.update': LISTER_OWN,
  'listing.submit': LISTER_OWN,
  'listing.pause': LISTER_OWN,
  'listing.resume': LISTER_OWN,
  'listing.archive': LISTER_OWN,
  'listing.mark_rented_sold': LISTER_OWN,
  'listing.reopen': LISTER_OWN,
  'listing.renew': LISTER_OWN,
  'listing.boost': LISTER_OWN,
  'listing.boost_cancel': LISTER_OWN,

  'listing.approve': MOD_OR_ADMIN,
  'listing.reject': MOD_OR_ADMIN,
  'listing.remove': MOD_OR_ADMIN,
  'listing.report': SEEKER_ONLY,
  'report.resolve': { allow: staffOn(M), deny: { who: 'a user', actor: U } },

  'verification.submit': { allow: { who: 'a user, for their own profile', actor: U, resource: { ownerId: ME } }, deny: { who: 'a user, for somebody else’s profile', actor: U, resource: { ownerId: OTHER } } },
  'agency.manage': { allow: { who: 'a user, for their own agency page', actor: U, resource: { ownerId: ME } }, deny: { who: 'a user, for somebody else’s agency page', actor: U, resource: { ownerId: OTHER } } },
  'verification.review': { allow: staffOn(A, { ownerId: OTHER }), deny: staffOn(F, { ownerId: OTHER }) },
  'verification.revoke': { allow: staffOn(M, { ownerId: OTHER }), deny: staffOn(F, { ownerId: OTHER }) },

  'conversation.start': { allow: seekerOnOther, deny: staffOn(M, { listingOwnerId: OTHER }) },
  'message.send': {
    allow: { who: 'a participant', actor: U, resource: { participantIds: [ME, OTHER] } },
    deny: { who: 'a user who is not in the thread', actor: U, resource: { participantIds: [OTHER, 'third'] } },
  },
  'conversation.read': {
    allow: { who: 'a participant', actor: U, resource: { participantIds: [ME, OTHER] } },
    deny: { who: 'a user who is not in the thread', actor: U, resource: { participantIds: [OTHER, 'third'] } },
  },
  'conversation.read_reported': {
    allow: staffOn(M, { hasOpenReport: true }),
    deny: staffOn(M, { hasOpenReport: false }),
  },
  'user.block': { allow: { who: 'a user', actor: U }, deny: staffOn(F) },
  'notification.preferences': {
    allow: { who: 'a user, for their own preferences', actor: U, resource: { ownerId: ME } },
    deny: { who: 'a user, for somebody else’s preferences', actor: U, resource: { ownerId: OTHER } },
  },
  'account.own_data': {
    allow: { who: 'a user, for their own favorites and notices', actor: U, resource: { ownerId: ME } },
    deny: { who: 'a user, for somebody else’s favorites and notices', actor: U, resource: { ownerId: OTHER } },
  },

  'account.delete': {
    allow: { who: 'a user, for their own account (a suspended member too: it is a read-mode key)', actor: U, resource: { ownerId: ME } },
    deny: { who: 'a moderator (an Admin removes a staff account, nobody deletes it themselves)', actor: M, resource: { ownerId: ME } },
  },

  'offer.submit': SEEKER_ONLY,
  'offer.withdraw': SEEKER_ONLY,
  'offer.counter': { allow: seekerOnOther, deny: staffOn(M, { listingOwnerId: OTHER }) },
  'offer.accept': LISTER_OWN,
  'offer.decline': LISTER_OWN,

  'viewing.request': SEEKER_ONLY,
  'viewing.cancel': SEEKER_ONLY,
  'viewing.confirm': LISTER_OWN,
  'viewing.decline': LISTER_OWN,
  'viewing.reschedule': LISTER_OWN,
  'contact.reveal_phone': SEEKER_ONLY,
  'contact.preferences': {
    allow: { who: 'a user, for their own contact preferences', actor: U, resource: { ownerId: ME } },
    deny: { who: 'a moderator (staff cannot list)', actor: M, resource: { ownerId: ME } },
  },

  'order.create': { allow: { who: 'a user', actor: U }, deny: staffOn(F) },
  'order.cancel': { allow: { who: 'the buyer', actor: U, resource: { ownerId: ME } }, deny: { who: 'another user', actor: U, resource: { ownerId: OTHER } } },
  'subscription.manage': { allow: { who: 'the subscriber', actor: U, resource: { ownerId: ME } }, deny: { who: 'another user', actor: U, resource: { ownerId: OTHER } } },
  'payment.submit_receipt': { allow: { who: 'the buyer', actor: U, resource: { ownerId: ME } }, deny: { who: 'another user', actor: U, resource: { ownerId: OTHER } } },
  'payment.confirm': FIN_OR_ADMIN,
  'payment.reject': FIN_OR_ADMIN,
  'payment.refund': FIN_OR_ADMIN,
  'entitlement.grant': FIN_OR_ADMIN,
  'invoice.read': { allow: { who: 'the buyer', actor: U, resource: { ownerId: ME } }, deny: { who: 'another user', actor: U, resource: { ownerId: OTHER } } },

  'catalog.manage': ADMIN_ONLY,
  'plan.manage': ADMIN_ONLY,
  'bank_account.manage': ADMIN_ONLY,
  'user.suspend': { allow: staffOn(M, { ownerId: OTHER, targetRole: 'user' }), deny: staffOn(M, { ownerId: OTHER, targetRole: 'admin' }) },
  'user.reinstate': { allow: staffOn(M, { ownerId: OTHER, targetRole: 'user' }), deny: staffOn(F, { ownerId: OTHER, targetRole: 'user' }) },
  'staff.manage': { allow: staffOn(A, { ownerId: OTHER }), deny: staffOn(M, { ownerId: OTHER }) },
  'location.manage': ADMIN_ONLY,
  'settings.manage': ADMIN_ONLY,
  'feature_flag.manage': ADMIN_ONLY,
  'audit.read': { allow: staffOn(M, { ownerId: ME }), deny: staffOn(M, { ownerId: OTHER }) },
  'report.revenue': { allow: staffOn(F), deny: staffOn(M) },
  'analytics.listing': LISTER_OWN,
  'import.manage': ADMIN_ONLY,
};

describe('one allow test and one deny test per key', () => {
  it('has a case for every key and no case for a key that is gone', () => {
    expect(Object.keys(CASES).sort()).toEqual([...ACTIONS].sort());
  });

  for (const action of ACTIONS) {
    describe(action, () => {
      it(`allows ${CASES[action].allow.who}`, () => {
        const { actor: a, resource } = CASES[action].allow;
        expect(can(a, action, resource)).toBe(true);
        expect(() => assertCan(a, action, resource)).not.toThrow();
      });
      it(`denies ${CASES[action].deny.who}`, () => {
        const { actor: a, resource } = CASES[action].deny;
        expect(can(a, action, resource)).toBe(false);
        expect(() => assertCan(a, action, resource)).toThrow(PermissionDeniedError);
      });
    });
  }
});

describe('the lister and the seeker are told apart', () => {
  it('offer.counter: the seeker counters on another’s listing, the lister on their own, and a stranger on neither', () => {
    expect(can(U, 'offer.counter', { listingOwnerId: OTHER })).toBe(true);
    expect(can(U, 'offer.counter', { listingOwnerId: ME })).toBe(true);
    expect(can(U, 'offer.counter', {})).toBe(false);
  });

  it('conversation.start: the lister cell is own-thread, so a lister cannot open a thread on their own listing', () => {
    expect(can(U, 'conversation.start', { listingOwnerId: ME })).toBe(false);
    expect(can(U, 'conversation.start', { listingOwnerId: ME, participantIds: [ME, OTHER] })).toBe(true);
  });

  it('fails closed: a seeker cell needs the listing’s lister to be loaded', () => {
    for (const action of ['listing.report', 'offer.submit', 'offer.withdraw', 'viewing.request', 'viewing.cancel', 'contact.reveal_phone', 'conversation.start'] as const) {
      expect(can(U, action, {}), action).toBe(false);
    }
  });

  it('verification.submit: own only, and staff never, even for their own profile', () => {
    expect(can(U, 'verification.submit', {})).toBe(false);
    for (const staff of [M, F, A]) expect(can(staff, 'verification.submit', { ownerId: ME }), staff.role).toBe(false);
  });

  it('fails closed: a lister cell needs the listing’s lister to be loaded', () => {
    for (const action of ['listing.update', 'listing.pause', 'offer.accept', 'viewing.confirm', 'analytics.listing'] as const) {
      expect(can(U, action, {}), action).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Sweeps
// ---------------------------------------------------------------------------

/** The most permissive facts a row can carry, from both sides of the listing. */
const MAX_FACTS: ResourceScope[] = [
  { ownerId: ME, listingOwnerId: ME, participantIds: [ME], hasOpenReport: true, targetRole: 'user' },
  { ownerId: OTHER, listingOwnerId: OTHER, participantIds: [ME, OTHER], hasOpenReport: true, targetRole: 'user' },
  { ownerId: ME, listingOwnerId: OTHER, participantIds: [ME], hasOpenReport: true, targetRole: 'user' },
  { ownerId: OTHER, listingOwnerId: ME, participantIds: [ME], hasOpenReport: true, targetRole: 'user' },
];

describe('sweeps', () => {
  const ROLES: ActorRole[] = ['user', 'moderator', 'finance', 'admin'];

  for (const role of ROLES) {
    it(`${role}: a key none of its columns grants is denied under the most permissive facts`, () => {
      const a = actor(role);
      for (const action of ACTIONS) {
        const grantsSomething = columnsFor(role).some((c) => PERMISSION_MATRIX[action].cells[c].kind !== 'deny');
        if (grantsSomething) continue;
        for (const facts of MAX_FACTS) expect(can(a, action, facts), `${role} / ${action}`).toBe(false);
        expect(couldAct(a, action), `${role} / ${action} (couldAct)`).toBe(false);
      }
    });

    it(`${role}: a key one of its columns grants is in its repertoire`, () => {
      const a = actor(role);
      for (const action of ACTIONS) {
        const grantsSomething = columnsFor(role).some((c) => PERMISSION_MATRIX[action].cells[c].kind !== 'deny');
        expect(couldAct(a, action), `${role} / ${action}`).toBe(grantsSomething);
      }
    });
  }

  it('staff cannot list, chat, offer, request a viewing, reveal a phone number or buy', () => {
    const userOnly: Action[] = [
      'listing.create', 'listing.update', 'listing.submit', 'listing.pause', 'listing.resume', 'listing.archive',
      'listing.mark_rented_sold', 'listing.reopen', 'listing.renew', 'listing.report', 'verification.submit', 'agency.manage',
      'conversation.start', 'conversation.read', 'message.send', 'user.block', 'offer.submit', 'offer.withdraw', 'offer.counter',
      'offer.accept', 'offer.decline', 'viewing.request', 'viewing.cancel', 'viewing.confirm', 'viewing.decline',
      'viewing.reschedule', 'contact.reveal_phone', 'order.create', 'order.cancel', 'subscription.manage', 'payment.submit_receipt',
    ];
    for (const staff of [M, F, A]) {
      for (const action of userOnly) {
        for (const facts of MAX_FACTS) expect(can(staff, action, facts), `${staff.role} / ${action}`).toBe(false);
      }
    }
  });

  it('only admin reaches the configuration keys', () => {
    for (const action of ['catalog.manage', 'plan.manage', 'bank_account.manage', 'staff.manage', 'location.manage', 'settings.manage', 'feature_flag.manage'] as const) {
      expect(can(A, action, { ownerId: OTHER }), action).toBe(true);
      for (const other of [U, M, F]) expect(can(other, action, { ownerId: OTHER }), `${other.role} / ${action}`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Named decisions
// ---------------------------------------------------------------------------

describe('status (spec §1)', () => {
  const suspended = actor('user', { status: 'suspended' });
  const deleted = actor('user', { status: 'deleted' });

  it('a suspended user keeps the read keys and loses every write key', () => {
    expect(can(suspended, 'invoice.read', { ownerId: ME })).toBe(true);
    expect(can(suspended, 'analytics.listing', { listingOwnerId: ME })).toBe(true);
    expect(can(suspended, 'conversation.read', { participantIds: [ME, OTHER] })).toBe(true);
    expect(can(suspended, 'message.send', { participantIds: [ME, OTHER] })).toBe(false);
    for (const action of ACTIONS) {
      if (PERMISSION_MATRIX[action].mode !== 'write') continue;
      for (const facts of MAX_FACTS) expect(can(suspended, action, facts), action).toBe(false);
    }
  });

  it('a deleted actor is denied everything, reads included', () => {
    expect(can(deleted, 'invoice.read', { ownerId: ME })).toBe(false);
    for (const action of ACTIONS) for (const facts of MAX_FACTS) expect(can(deleted, action, facts), action).toBe(false);
    expect(couldAct(deleted, 'invoice.read')).toBe(false);
  });

  it('a suspended staff member keeps reading and loses writing, like anyone else', () => {
    const mod = actor('moderator', { status: 'suspended' });
    expect(can(mod, 'audit.read', { ownerId: ME })).toBe(true);
    expect(can(mod, 'listing.approve', { listingOwnerId: OTHER })).toBe(false);
  });

  it('names the reason: account_suspended only when the role could have done it', () => {
    expect(denialReason(suspended, 'listing.update', { listingOwnerId: ME })).toBe('account_suspended');
    expect(denialReason(suspended, 'listing.update', { listingOwnerId: OTHER })).toBe('forbidden');
    expect(denialReason(suspended, 'listing.approve', { listingOwnerId: OTHER })).toBe('forbidden');
    expect(denialReason(U, 'listing.update', { listingOwnerId: OTHER })).toBe('forbidden');
  });

  it('assertCan carries the reason, and the AppError the portal maps', () => {
    let thrown: unknown;
    try {
      assertCan(suspended, 'listing.update', { listingOwnerId: ME });
    } catch (e) {
      thrown = e;
    }
    expect(isPermissionDenied(thrown)).toBe(true);
    expect((thrown as PermissionDeniedError).reason).toBe('account_suspended');
    expect((thrown as PermissionDeniedError).appError.code).toBe('ASSIGNMENT_BLOCKED');

    try {
      assertCan(U, 'listing.update', { listingOwnerId: OTHER });
    } catch (e) {
      thrown = e;
    }
    expect((thrown as PermissionDeniedError).reason).toBe('forbidden');
    expect((thrown as PermissionDeniedError).appError.code).toBe('FORBIDDEN');
  });

  it('assertCouldAct names the reason too', () => {
    expect(() => assertCouldAct(U, 'settings.manage')).toThrow(PermissionDeniedError);
    try {
      assertCouldAct(actor('user', { status: 'suspended' }), 'listing.create');
    } catch (e) {
      expect((e as PermissionDeniedError).reason).toBe('account_suspended');
    }
    expect(() => assertCouldAct(U, 'listing.create')).not.toThrow();
  });

  it('forbidden() names the key in its default message', () => {
    expect(forbidden('payment.confirm').message).toContain('payment.confirm / payment.reject');
  });
});

describe('separation of duties (spec §3)', () => {
  it('finance cannot confirm, reject or refund an order that is theirs, and can for anyone else’s', () => {
    for (const action of ['payment.confirm', 'payment.reject', 'payment.refund'] as const) {
      expect(can(F, action, { ownerId: ME }), action).toBe(false);
      expect(can(F, action, { ownerId: OTHER }), action).toBe(true);
    }
  });

  it('admin has no exemption: the same row is refused to them', () => {
    expect(can(A, 'payment.confirm', { ownerId: ME })).toBe(false);
    expect(can(A, 'payment.confirm', { ownerId: OTHER })).toBe(true);
  });

  it('a staff member cannot suspend, reinstate or re-role themselves', () => {
    expect(can(A, 'user.suspend', { ownerId: ME, targetRole: 'admin' })).toBe(false);
    expect(can(M, 'user.suspend', { ownerId: ME, targetRole: 'user' })).toBe(false);
    expect(can(A, 'staff.manage', { ownerId: ME })).toBe(false);
    expect(can(A, 'staff.manage', { ownerId: OTHER })).toBe(true);
  });

  it('a staff member cannot approve, reject or take down a listing that is theirs', () => {
    for (const action of ['listing.approve', 'listing.reject', 'listing.remove'] as const) {
      expect(can(M, action, { listingOwnerId: ME }), action).toBe(false);
      expect(can(A, action, { listingOwnerId: ME }), action).toBe(false);
      expect(can(M, action, { listingOwnerId: OTHER }), action).toBe(true);
    }
  });

  it('does not apply to reads, so a staff member can read their own audit trail', () => {
    expect(can(A, 'audit.read', { ownerId: ME })).toBe(true);
    expect(can(M, 'audit.read', { ownerId: ME })).toBe(true);
  });
});

describe('moderator reach', () => {
  it('suspends and reinstates plain users, never staff', () => {
    for (const action of ['user.suspend', 'user.reinstate'] as const) {
      expect(can(M, action, { ownerId: OTHER, targetRole: 'user' }), action).toBe(true);
      for (const role of ['admin', 'moderator', 'finance'] as const) {
        expect(can(M, action, { ownerId: OTHER, targetRole: role }), `${action} → ${role}`).toBe(false);
      }
      expect(can(M, action, { ownerId: OTHER }), `${action} without targetRole`).toBe(false);
      expect(can(A, action, { ownerId: OTHER, targetRole: 'moderator' }), `${action} by admin`).toBe(true);
    }
  });

  it('reads a thread only while it has an open report; the other staff roles never do', () => {
    expect(can(M, 'conversation.read_reported', { hasOpenReport: true })).toBe(true);
    expect(can(M, 'conversation.read_reported', {})).toBe(false);
    expect(can(F, 'conversation.read_reported', { hasOpenReport: true })).toBe(false);
    expect(can(U, 'conversation.read_reported', { hasOpenReport: true, participantIds: [ME] })).toBe(false);
  });
});

describe('audit.read', () => {
  it('moderator and finance read their own actions only; admin reads all', () => {
    for (const staff of [M, F]) {
      expect(can(staff, 'audit.read', { ownerId: ME })).toBe(true);
      expect(can(staff, 'audit.read', { ownerId: OTHER })).toBe(false);
    }
    expect(can(A, 'audit.read', { ownerId: OTHER })).toBe(true);
    expect(can(A, 'audit.read')).toBe(true);
  });
});

describe('actorFromProfile (profiles.role and profiles.status, S2.3)', () => {
  const p = (role: string, status = 'active') => ({ id: ME, role, status });

  it('passes the v2 role and status through', () => {
    expect(actorFromProfile(p('admin'))).toEqual({ id: ME, role: 'admin', status: 'active' });
    expect(actorFromProfile(p('moderator', 'suspended'))).toEqual({ id: ME, role: 'moderator', status: 'suspended' });
    expect(actorFromProfile(p('user', 'deleted'))).toEqual({ id: ME, role: 'user', status: 'deleted' });
  });

  it('a soft-deleted profile is deleted whatever its status says', () => {
    expect(actorFromProfile({ ...p('user'), deleted_at: new Date() }).status).toBe('deleted');
  });

  it('fails closed on anything that is not exactly a v2 value: no staff power, every key refused', () => {
    // A v1 value (a stale session or a hand-built row) is NOT mapped any more.
    for (const role of ['super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant', 'call_center_agent', '']) {
      const a = actorFromProfile(p(role));
      expect(a.role, role).toBe('user');
      expect(a.status, role).toBe('deleted');
      for (const action of ['listing.create', 'listing.approve', 'report.resolve', 'user.suspend', 'payment.confirm', 'settings.manage'] as const) {
        expect(can(a, action, { ownerId: OTHER, listingOwnerId: OTHER, targetRole: 'user' }), `${role} / ${action}`).toBe(false);
      }
    }
    expect(actorFromProfile({ id: ME, role: null }).status).toBe('deleted');
    expect(actorFromProfile(p('user', 'blocked')).status).toBe('deleted'); // the v1 assignment values are not statuses
  });
});
