/**
 * Phase 2.1 acceptance: 100% of the §2.1 matrix rows are covered, in both
 * directions, for every role.
 *
 * The suite is table-driven from `PERMISSION_MATRIX` itself, so a row added
 * without a rule, or a cell whose rule cannot be satisfied, fails here rather
 * than shipping as a silent deny (or a silent allow).
 *
 * Three layers:
 *
 * 1. **Structure** — every row has all nine columns, and no relational-column
 *    cell is a bare `always` (that would leak the grant to any actor, since
 *    relational columns are not role-gated).
 * 2. **Generic allow/deny** — for each row × column, a resource built to
 *    satisfy exactly that cell must grant; a resource pointing at a different
 *    city, sub-city, advisor, customer, executor, capturer and closer, with a
 *    terminal requirement status, must not. The expectation under mismatch is
 *    derived independently of `can()` (only `✓` and the role-only premium-broker
 *    custody cell survive it), so the two implementations have to agree.
 * 3. **Named decisions** — the D2/D4/D6/D10 prohibitions and the status-scoped
 *    grants, asserted explicitly, because those are the rows a future edit is
 *    most likely to get wrong.
 */

import { describe, it, expect } from 'vitest';

import {
  ACTIONS,
  COLUMNS,
  PERMISSION_MATRIX,
  RELATIONAL_COLUMNS,
  ROLE_COLUMNS,
  assertCan,
  can,
  forbidden,
  isPermissionDenied,
  roleColumnFor,
  type Action,
  type Actor,
  type ActorRole,
  type Column,
  type ResourceScope,
  type Rule,
} from '../domain/permissions';

// ---------------------------------------------------------------------------
// Fixture world: city-A / sc-A1 is "mine", city-Z / sc-Z1 is somebody else's.
// ---------------------------------------------------------------------------

const CITY = 'city-A';
const SUBCITY = 'sc-A1';

const actor = (over: Partial<Actor> & Pick<Actor, 'id' | 'role'>): Actor => ({
  assignmentStatus: 'active',
  ...over,
});

/**
 * One actor per column. The `executor` column's actor is a SubCity Admin scoped
 * to a *different* city, so its own role column can never grant by scope and
 * the executor column is the only thing under test.
 */
const ACTOR: Record<Column, Actor> = {
  intake_agent: actor({ id: 'intake', role: 'intake_agent', cityIds: [CITY] }),
  advisor: actor({ id: 'adv', role: 'advisor', cityIds: [CITY], subCityIds: [SUBCITY] }),
  subcity_admin: actor({ id: 'sca', role: 'subcity_admin', cityIds: [CITY], subCityIds: [SUBCITY] }),
  city_admin: actor({ id: 'ca', role: 'city_admin', cityIds: [CITY] }),
  super_admin: actor({ id: 'sa', role: 'super_admin' }),
  customer: actor({ id: 'cust', role: 'tenant' }),
  property_side: actor({
    id: 'pb',
    role: 'local_broker',
    isPremiumBroker: true,
    // Also an owner, so the `owner_capability` cell has an actor that can satisfy it.
    isOwner: true,
    cityIds: [CITY],
    subCityIds: [SUBCITY],
  }),
  executor: actor({ id: 'exec', role: 'subcity_admin', cityIds: ['city-B'], subCityIds: ['sc-B1'] }),
  city_finance: actor({ id: 'fin', role: 'city_finance', cityIds: [CITY] }),
};

/** Every scoping field points somewhere this actor is not. */
const MISMATCH: ResourceScope = {
  cityId: 'city-Z',
  subCityId: 'sc-Z1',
  currentAdvisorId: 'other-advisor',
  currentAdvisorIds: ['other-advisor'],
  requirementStatus: 'cancelled',
  listingResponderId: 'other-owner',
  customerProfileId: 'other-customer',
  executorId: 'other-executor',
  showingStatus: 'in_progress',
  currentAdvisorStatus: 'active',
  currentAdvisorSubCityId: 'sc-Z1',
  assigneeId: 'other-assignee',
  filledById: 'other-filler',
  designatedCloserId: 'other-closer',
  capturerIds: ['other-capturer'],
  dealLinked: false,
  calendarOwnerId: 'other-owner',
};

/** A resource that satisfies exactly `rule` for `a`, or null when the rule never grants. */
function satisfy(rule: Rule, a: Actor): ResourceScope | null {
  const scoped: ResourceScope = { cityId: CITY, subCityId: SUBCITY, currentAdvisorId: a.id };
  switch (rule.kind) {
    case 'deny':
    case 'veto':
    case 'system':
    case 'rpc_only':
      return null;
    case 'always':
    case 'premium_broker':
      return {};
    case 'owner_capability':
      return a.isOwner ? {} : null;
    case 'scope':
      return scoped;
    case 'scope_while':
      return { ...scoped, requirementStatus: rule.statuses?.[0] };
    case 'advisor_owner':
      return { currentAdvisorId: a.id };
    case 'advisor_owner_while':
      return { currentAdvisorId: a.id, requirementStatus: rule.statuses?.[0] };
    case 'advisor_owner_or_cover':
      return { currentAdvisorId: a.id };
    case 'scope_if_advisor_inactive':
      return { ...scoped, currentAdvisorId: 'other-advisor', currentAdvisorStatus: 'revoked' };
    case 'subcity_advisors':
      return { currentAdvisorSubCityId: SUBCITY };
    case 'customer_self':
      return { customerProfileId: a.id };
    case 'customer_self_before_start':
      return { customerProfileId: a.id, showingStatus: 'confirmed' };
    case 'property_side':
    case 'property_side_lister':
    case 'premium_broker_listing':
      return { listingResponderId: a.id };
    case 'executor':
    case 'premium_broker_executor':
      return { executorId: a.id };
    case 'assignee':
      return { assigneeId: a.id };
    case 'filled_by':
    case 'filled_by_or_closer':
      return { filledById: a.id };
    case 'capturer':
    case 'premium_broker_capturer':
      return { capturerIds: [a.id] };
    case 'designated_closer':
    case 'premium_broker_closer':
      return { designatedCloserId: a.id };
    case 'deal_linked':
      return { dealLinked: true };
    case 'own_calendar':
    case 'broker_own_calendar':
      return { calendarOwnerId: a.id };
  }
}

/**
 * What `can()` must return against `MISMATCH`, derived without calling it: only
 * an unconditional `✓` and the role-only premium-broker custody cell survive a
 * resource that matches nothing.
 */
const RESOURCE_INDEPENDENT = new Set(['always', 'premium_broker', 'owner_capability']);

function expectedUnderMismatch(action: Action, a: Actor): boolean {
  const def = PERMISSION_MATRIX[action];
  const roleColumn = roleColumnFor(a.role);
  if (a.assignmentStatus === 'revoked') return false;
  if (a.assignmentStatus === 'blocked' && def.mode === 'write') return false;
  if (roleColumn && def.cells[roleColumn].kind === 'veto') return false;

  const applicable: Rule[] = [...RELATIONAL_COLUMNS.map((c) => def.cells[c])];
  if (roleColumn) applicable.push(def.cells[roleColumn]);

  return applicable.some((rule) => {
    if (!RESOURCE_INDEPENDENT.has(rule.kind)) return false;
    // The premium-broker custody cell is role-only, so it needs the role.
    if (rule.kind === 'premium_broker') return a.role === 'local_broker' && a.isPremiumBroker === true;
    if (rule.kind === 'owner_capability') return a.isOwner === true;
    return true;
  });
}

const ALL_ROLES: ActorRole[] = [
  'super_admin',
  'city_admin',
  'city_finance',
  'subcity_admin',
  'intake_agent',
  'advisor',
  'local_broker',
  'tenant',
];

// ---------------------------------------------------------------------------
// 1. Structure
// ---------------------------------------------------------------------------

describe('matrix structure', () => {
  it('is the full §2.1 + §2.7 action set, and only it', () => {
    expect([...ACTIONS].sort()).toEqual(
      [
        'activity.log',
        'agreement.create',
        'agreement.edit',
        'agreement.owner_signed',
        'agreement.photo',
        'agreement.tenant_signed',
        'agreement_code.allocate',
        'agreement_code.hold',
        'agreement_code.issue',
        'agreement_code.void',
        'calendar.manage_own',
        'customer.create',
        'customer.find',
        'customer.merge',
        'customer.read',
        'customer.set_status',
        'customer.update',
        'deal.abandon',
        'deal.close',
        'deal.finance',
        'deal.reject',
        'deal.resubmit',
        'deal.verify',
        'follow_up.complete',
        'follow_up.schedule',
        'inquiry.handle',
        'lister_task.resolve',
        'offer.confirm_draft',
        'offer.customer_side_respond',
        'offer.draft',
        'offer.ghost_call',
        'offer.guest_cancel',
        'offer.guest_draft',
        'offer.guest_verify',
        'offer.nudge',
        'offer.outreach_log',
        'offer.property_side_respond',
        'offer.read',
        'offer.report_fall_through',
        'offer.resolve_off_platform',
        'offer.submit',
        'requirement.activate',
        'requirement.assign',
        'requirement.cancel',
        'requirement.create',
        'requirement.expire',
        'requirement.fulfill',
        'requirement.merge',
        'requirement.move_listing',
        'requirement.pause',
        'requirement.qualify',
        'requirement.read',
        'requirement.reassign',
        'requirement.resume',
        'requirement.update_criteria',
        'reservation.extend',
        'reservation_conflict.resolve',
        'shortlist.write',
        'showing.assign_executor',
        'showing.be_executor',
        'showing.book',
        'showing.cancel',
        'showing.complete',
        'showing.flag_bypass',
        'showing.no_show',
        'showing.outcome',
        'showing.read',
        'showing.reschedule',
        'showing.start',
        'showing.verify_otp',
        // P2.3 step 2 (§2.7): the admin-module rows.
        'finance.verify', 'finance.reject', 'finance.settle', 'finance.adjust', 'payout.approve',
        'payout.settle', 'payout.reject', 'variance.approve', 'deal.manual_override',
        'adjustment.decide', 'user.manage', 'commission.escalate', 'lease.renew', 'document.upload',
        'boost.configure', 'boost.review', 'broker_application.review', 'broker.manage', 'broker.set_tier', 'commission_rule.manage', 'commission_rule.propose', 'payment_account.manage', 'geography.manage_city', 'geography.manage_subcity', 'dispute.resolve', 'dispute.raise', 'listing_report.review', 'listing.create', 'listing.edit', 'listing.review', 'listing.close', 'listing.media', 'listing.configure', 'listing.reclassify', 'verification.review', 'verification.upload_identity', 'subcity_profile.manage', 'system_config.edit', 'system_config.edit_financial',
        'owner_listing.create', 'owner_listing.edit', 'owner_listing.media', 'owner_listing.verify', 'owner_listing.read',
        'report.read', 'broker_integrity.read', 'legacy.resolve',
      ].sort(),
    );
  });

  it('gives every row all nine columns and a label', () => {
    for (const action of ACTIONS) {
      const def = PERMISSION_MATRIX[action];
      expect(def.label, action).toBeTruthy();
      expect(def.mode === 'read' || def.mode === 'write', action).toBe(true);
      for (const column of COLUMNS) {
        expect(def.cells[column], `${action} / ${column}`).toBeTruthy();
      }
      expect(Object.keys(def.cells).sort()).toEqual([...COLUMNS].sort());
    }
  });

  it('never puts a bare ✓ in a relational column', () => {
    // Relational columns are not role-gated, so an unconditional grant there
    // would apply to every actor in the system.
    for (const action of ACTIONS) {
      for (const column of RELATIONAL_COLUMNS) {
        expect(PERMISSION_MATRIX[action].cells[column].kind, `${action} / ${column}`).not.toBe('always');
      }
    }
  });

  it('marks the system-only rows as reachable by nobody', () => {
    for (const action of ACTIONS) {
      const def = PERMISSION_MATRIX[action];
      if (!def.system) continue;
      for (const column of COLUMNS) expect(def.cells[column].kind, action).toBe('system');
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Generic allow / deny, every row × every column
// ---------------------------------------------------------------------------

const NEVER_GRANTS = ['deny', 'veto', 'system', 'rpc_only'];

/**
 * Every role-scope fact satisfied at once, and no relational one: the actor is
 * in city-A and sub-city-A1, owns the requirement, the requirement is live and
 * its advisor is revoked. Nothing points at the actor as customer, responder,
 * executor, assignee, filler, closer or capturer, and the calendar belongs to
 * someone else, so only a role column can grant against it.
 */
const FULL_ROLE_SCOPE: ResourceScope = {
  cityId: CITY,
  subCityId: SUBCITY,
  currentAdvisorId: 'SELF',
  currentAdvisorStatus: 'revoked',
  currentAdvisorSubCityId: SUBCITY,
  requirementStatus: 'active',
  calendarOwnerId: 'nobody',
};

/** Independent re-reading of one role-column cell against `FULL_ROLE_SCOPE`. */
function grantsUnderFullRoleScope(rule: Rule): boolean {
  switch (rule.kind) {
    case 'always':
    case 'scope':
    case 'advisor_owner':
    case 'advisor_owner_or_cover':
    case 'scope_if_advisor_inactive':
    case 'subcity_advisors':
      return true;
    case 'scope_while':
    case 'advisor_owner_while':
      return (rule.statuses ?? []).includes('active');
    default:
      // Relational and custody rules have nothing to match here.
      return false;
  }
}

describe('every row × every column', () => {
  for (const action of ACTIONS) {
    for (const column of COLUMNS) {
      const rule = PERMISSION_MATRIX[action].cells[column];
      const a = ACTOR[column];
      const roleColumn = roleColumnFor(a.role);
      const vetoed = Boolean(roleColumn && PERMISSION_MATRIX[action].cells[roleColumn].kind === 'veto');
      const resource = satisfy(rule, a);

      if (resource && !vetoed) {
        it(`allows ${column} → ${action} (${rule.kind})`, () => {
          expect(can(a, action, resource)).toBe(true);
        });
      } else {
        it(`gives ${column} → ${action} no grant at all (${rule.kind})`, () => {
          // `–`, **never**, "system only" and "via entry RPCs" are the only
          // cells with nothing to satisfy. Anything else must be reachable.
          expect(NEVER_GRANTS, `${action} / ${column}`).toContain(rule.kind);
        });
      }

      it(`denies ${column} → ${action} on a scope mismatch`, () => {
        expect(can(a, action, MISMATCH)).toBe(expectedUnderMismatch(action, a));
      });
    }

    // Role columns, decided against a resource no relational cell can touch.
    for (const column of ROLE_COLUMNS) {
      it(`decides ${column} → ${action} on role scope alone`, () => {
        const a = { ...ACTOR[column], id: 'SELF', subCityIds: [SUBCITY], cityIds: [CITY] };
        const cell = PERMISSION_MATRIX[action].cells[column];
        expect(can(a, action, FULL_ROLE_SCOPE)).toBe(grantsUnderFullRoleScope(cell));
      });
    }
  }
});

describe('an actor with no role column and no relationship', () => {
  it('gets nothing, on any row', () => {
    const stranger = actor({ id: 'nobody', role: 'tenant' });
    for (const action of ACTIONS) {
      expect(can(stranger, action, {}), action).toBe(false);
      expect(can(stranger, action, { cityId: CITY, subCityId: SUBCITY }), action).toBe(false);
    }
  });
});

describe('every row × every role, against a resource that matches nothing', () => {
  for (const action of ACTIONS) {
    for (const role of ALL_ROLES) {
      it(`${role} → ${action}`, () => {
        const a = actor({ id: `u-${role}`, role, cityIds: [CITY], subCityIds: [SUBCITY], isPremiumBroker: true });
        expect(can(a, action, MISMATCH)).toBe(expectedUnderMismatch(action, a));
      });
    }
  }
});

// ---------------------------------------------------------------------------
// 3. Named decisions
// ---------------------------------------------------------------------------

describe('assignment status', () => {
  const reads = ACTIONS.filter((x) => PERMISSION_MATRIX[x].mode === 'read');
  const writes = ACTIONS.filter((x) => PERMISSION_MATRIX[x].mode === 'write');

  it('revoked blocks everything, reads included', () => {
    const a = actor({ id: 'sa', role: 'super_admin', assignmentStatus: 'revoked' });
    for (const action of ACTIONS) expect(can(a, action, {}), action).toBe(false);
  });

  it('blocked keeps reads and loses writes', () => {
    const a = actor({ id: 'sa', role: 'super_admin', assignmentStatus: 'blocked' });
    for (const action of reads) {
      expect(can(a, action, {}), action).toBe(PERMISSION_MATRIX[action].cells.super_admin.kind === 'always');
    }
    for (const action of writes) expect(can(a, action, {}), action).toBe(false);
  });

  it('a blocked advisor keeps reading their own requirement but cannot write it', () => {
    const blocked = actor({ id: 'adv', role: 'advisor', assignmentStatus: 'blocked', subCityIds: [SUBCITY] });
    const own: ResourceScope = { currentAdvisorId: 'adv', requirementStatus: 'active' };
    expect(can(blocked, 'requirement.read', own)).toBe(true);
    expect(can(blocked, 'requirement.update_criteria', own)).toBe(false);
    expect(can(blocked, 'showing.book', own)).toBe(false);
  });
});

describe('D6 — execution is an assignment, not a role', () => {
  const showing: ResourceScope = { cityId: CITY, subCityId: SUBCITY, executorId: 'adv', currentAdvisorId: 'adv' };

  it('lets the advisor who owns the requirement execute their own showing', () => {
    const adv = ACTOR.advisor;
    for (const action of ['showing.start', 'showing.verify_otp', 'showing.complete', 'showing.no_show', 'showing.outcome'] as Action[]) {
      expect(can(adv, action, showing), action).toBe(true);
    }
  });

  it('refuses an advisor who is not the executor', () => {
    const other = actor({ id: 'adv-2', role: 'advisor', cityIds: [CITY], subCityIds: [SUBCITY] });
    expect(can(other, 'showing.verify_otp', showing)).toBe(false);
  });

  it('refuses super_admin even when it is named as the executor', () => {
    const sa = ACTOR.super_admin;
    expect(can(sa, 'showing.start', { executorId: 'sa' })).toBe(false);
    expect(can(sa, 'showing.complete', { executorId: 'sa' })).toBe(false);
    // …but it may still cancel or reassign.
    expect(can(sa, 'showing.cancel', {})).toBe(true);
    expect(can(sa, 'showing.assign_executor', {})).toBe(true);
  });

  it('refuses a non-executing role that somehow holds the executor id', () => {
    const tenant = actor({ id: 'cust', role: 'tenant' });
    expect(can(tenant, 'showing.start', { executorId: 'cust' })).toBe(false);
  });

  it('gives a premium broker execution only as the assigned executor', () => {
    const pb = ACTOR.property_side;
    expect(can(pb, 'showing.complete', { executorId: 'pb' })).toBe(true);
    expect(can(pb, 'showing.complete', { executorId: 'someone-else', listingResponderId: 'pb' })).toBe(false);
  });

  it('admits a standard broker who IS the executor, and refuses them as a candidate', () => {
    // Parity with `_require_showing_executor`, which gates on
    // `role IN (advisor, local_broker, subcity_admin, city_admin)` and no tier:
    // the premium gate lives in `_executor_candidates`, i.e. at assignment, so
    // a standard broker can never *become* the executor in the first place.
    const standard = actor({ id: 'pb', role: 'local_broker', isPremiumBroker: false, cityIds: [CITY], subCityIds: [SUBCITY] });
    expect(can(standard, 'showing.complete', { executorId: 'pb' })).toBe(true);
    expect(can(standard, 'showing.be_executor', { cityId: CITY, subCityId: SUBCITY, listingResponderId: 'pb' })).toBe(false);
    const premium = actor({ id: 'pb', role: 'local_broker', isPremiumBroker: true, cityIds: [CITY], subCityIds: [SUBCITY] });
    expect(can(premium, 'showing.be_executor', { cityId: CITY, subCityId: SUBCITY, listingResponderId: 'pb' })).toBe(true);
  });

  it('lets the executor reschedule, and only the owner-cancel executor cancel', () => {
    expect(can(ACTOR.executor, 'showing.reschedule', { executorId: 'exec' })).toBe(true);
    expect(can(ACTOR.executor, 'showing.cancel', { executorId: 'exec' })).toBe(true);
    expect(can(ACTOR.executor, 'showing.book', { executorId: 'exec' })).toBe(false);
  });

  it('scopes executor eligibility without granting execution', () => {
    const cover = actor({ id: 'adv-3', role: 'advisor', cityIds: [CITY], subCityIds: ['sc-A2'] });
    expect(can(cover, 'showing.be_executor', { cityId: CITY, subCityId: SUBCITY })).toBe(true);
    expect(can(cover, 'showing.be_executor', { cityId: 'city-Z', subCityId: 'sc-Z1' })).toBe(false);
    expect(can(cover, 'showing.start', { cityId: CITY, subCityId: SUBCITY })).toBe(false);
    expect(can(ACTOR.super_admin, 'showing.be_executor', { cityId: CITY, subCityId: SUBCITY })).toBe(false);
  });

  it('gives advisors, SubCity and City Admins their own calendar and nobody else’s', () => {
    for (const column of ['advisor', 'subcity_admin', 'city_admin'] as Column[]) {
      const a = ACTOR[column];
      expect(can(a, 'calendar.manage_own', {}), column).toBe(true);
      expect(can(a, 'calendar.manage_own', { calendarOwnerId: a.id }), column).toBe(true);
      expect(can(a, 'calendar.manage_own', { calendarOwnerId: 'someone-else' }), column).toBe(false);
    }
    expect(can(ACTOR.property_side, 'calendar.manage_own', {})).toBe(true);
    expect(can(ACTOR.super_admin, 'calendar.manage_own', {})).toBe(false);
  });
});

describe('D4 — negotiation authority', () => {
  const offer: ResourceScope = {
    cityId: CITY,
    subCityId: SUBCITY,
    currentAdvisorId: 'adv',
    customerProfileId: 'cust',
    listingResponderId: 'pb',
  };

  it('never lets the advisor act for the property side, even as the responder', () => {
    const adv = ACTOR.advisor;
    expect(can(adv, 'offer.property_side_respond', offer)).toBe(false);
    expect(can(adv, 'offer.property_side_respond', { ...offer, listingResponderId: 'adv' })).toBe(false);
  });

  it('lets the advisor act for their own customer, and the customer themselves', () => {
    expect(can(ACTOR.advisor, 'offer.customer_side_respond', offer)).toBe(true);
    expect(can(ACTOR.advisor, 'offer.submit', offer)).toBe(true);
    expect(can(ACTOR.advisor, 'offer.draft', offer)).toBe(true);
    expect(can(ACTOR.customer, 'offer.customer_side_respond', offer)).toBe(true);
    expect(can(ACTOR.customer, 'offer.confirm_draft', offer)).toBe(true);
    expect(can(ACTOR.customer, 'offer.draft', offer)).toBe(false);
  });

  it('keeps another customer out', () => {
    const stranger = actor({ id: 'cust-2', role: 'tenant' });
    expect(can(stranger, 'offer.confirm_draft', offer)).toBe(false);
    expect(can(stranger, 'offer.customer_side_respond', offer)).toBe(false);
  });

  it('lets intake and SubCity Admin act for the property side in scope only', () => {
    expect(can(ACTOR.intake_agent, 'offer.property_side_respond', offer)).toBe(true);
    expect(can(ACTOR.intake_agent, 'offer.property_side_respond', { ...offer, cityId: 'city-Z' })).toBe(false);
    expect(can(ACTOR.subcity_admin, 'offer.property_side_respond', offer)).toBe(true);
    expect(can(ACTOR.subcity_admin, 'offer.property_side_respond', { ...offer, subCityId: 'sc-Z1' })).toBe(false);
    // The document leaves city_admin out of this row.
    expect(can(ACTOR.city_admin, 'offer.property_side_respond', offer)).toBe(false);
  });

  it('super_admin is not on the customer side at all', () => {
    expect(can(ACTOR.super_admin, 'offer.draft', offer)).toBe(false);
    expect(can(ACTOR.super_admin, 'offer.submit', offer)).toBe(false);
    expect(can(ACTOR.super_admin, 'offer.customer_side_respond', offer)).toBe(false);
    expect(can(ACTOR.super_admin, 'offer.property_side_respond', offer)).toBe(true);
  });
});

describe('D10 — the advisor captures, the designated closer finalizes', () => {
  const agreement: ResourceScope = {
    cityId: CITY,
    subCityId: SUBCITY,
    capturerIds: ['adv', 'pb'],
    filledById: 'adv',
    designatedCloserId: 'pb',
    listingResponderId: 'pb',
  };

  it('lets any capturer create, and only filled_by edit or record the tenant signature', () => {
    const adv = ACTOR.advisor;
    const pb = ACTOR.property_side;
    expect(can(adv, 'agreement.create', agreement)).toBe(true);
    expect(can(pb, 'agreement.create', agreement)).toBe(true);
    expect(can(adv, 'agreement.tenant_signed', agreement)).toBe(true);
    expect(can(adv, 'agreement.edit', agreement)).toBe(true);
    // A capturer who did not fill it cannot sign or edit — the step the 72h
    // hard reserve hangs off (D10 rule 3, `_require_agreement_capturer`).
    expect(can(pb, 'agreement.tenant_signed', agreement)).toBe(false);
    expect(can(pb, 'agreement.edit', agreement)).toBe(false);
  });

  it('lets filled_by or the designated closer record the owner signature and the photo', () => {
    expect(can(ACTOR.advisor, 'agreement.owner_signed', agreement)).toBe(true);
    expect(can(ACTOR.property_side, 'agreement.owner_signed', agreement)).toBe(true);
    expect(can(ACTOR.property_side, 'agreement.photo', agreement)).toBe(true);
    const sca = ACTOR.subcity_admin;
    expect(can(sca, 'agreement.owner_signed', agreement)).toBe(false);
    expect(can(sca, 'agreement.owner_signed', { ...agreement, designatedCloserId: 'sca' })).toBe(true);
  });

  it('keeps super_admin and intake out of agreement capture entirely', () => {
    // Even handed a capturer list naming them — which `_agreement_capturers`
    // never produces — both are refused (D10 rule 1).
    const everything: ResourceScope = { ...agreement, capturerIds: ['sa', 'intake'], filledById: 'sa' };
    for (const action of ['agreement.create', 'agreement.edit', 'agreement.tenant_signed', 'agreement.owner_signed', 'agreement.photo'] as Action[]) {
      expect(can(ACTOR.super_admin, action, everything), action).toBe(false);
      expect(can(ACTOR.intake_agent, action, everything), action).toBe(false);
    }
  });

  it('fails closed when the capturer list was not loaded', () => {
    expect(can(ACTOR.advisor, 'agreement.create', { cityId: CITY, currentAdvisorId: 'adv' })).toBe(false);
  });

  it('never lets the advisor close the deal, closer or not', () => {
    expect(can(ACTOR.advisor, 'deal.close', agreement)).toBe(false);
    expect(can(ACTOR.advisor, 'deal.close', { ...agreement, designatedCloserId: 'adv' })).toBe(false);
  });

  it('lets the designated closer close, and nobody else in scope', () => {
    expect(can(ACTOR.property_side, 'deal.close', agreement)).toBe(true);
    const sca = ACTOR.subcity_admin;
    expect(can(sca, 'deal.close', agreement)).toBe(false);
    expect(can(sca, 'deal.close', { ...agreement, designatedCloserId: 'sca' })).toBe(true);
    expect(can(ACTOR.city_admin, 'deal.close', { ...agreement, designatedCloserId: 'ca' })).toBe(true);
    expect(can(ACTOR.super_admin, 'deal.close', agreement)).toBe(true);
  });

  it('lets the closer (and a City Admin / super_admin) resubmit and abandon a deal, nobody else', () => {
    for (const action of ['deal.resubmit', 'deal.abandon'] as Action[]) {
      expect(can(ACTOR.advisor, action, { ...agreement, designatedCloserId: 'adv' }), `${action} advisor`).toBe(false);
      expect(can(ACTOR.intake_agent, action, agreement), `${action} intake`).toBe(false);
      expect(can(ACTOR.subcity_admin, action, agreement), `${action} sca not closer`).toBe(false);
      expect(can(ACTOR.subcity_admin, action, { ...agreement, designatedCloserId: 'sca' }), `${action} sca closer`).toBe(true);
      expect(can(ACTOR.super_admin, action, agreement), `${action} super`).toBe(true);
      expect(can(ACTOR.city_finance, action, { cityId: CITY, designatedCloserId: 'fin' }), `${action} finance`).toBe(false);
    }
    expect(can(ACTOR.city_admin, 'deal.resubmit', agreement)).toBe(false);
    expect(can(ACTOR.city_admin, 'deal.abandon', agreement)).toBe(true);
  });

  it('P3.3 / P5.3: guest-offer actions (verify, draft, cancel) are for the owning advisor, intake / City Admin in their city and super_admin only', () => {
    const own = { cityId: CITY, currentAdvisorId: 'adv', requirementStatus: 'active' as const };
    for (const action of ['offer.guest_verify', 'offer.guest_draft', 'offer.guest_cancel'] as Action[]) {
      expect(can(ACTOR.advisor, action, own), `${action} owning advisor`).toBe(true);
      expect(can(ACTOR.advisor, action, { ...own, currentAdvisorId: 'someone-else' }), `${action} other advisor`).toBe(false);
      expect(can(ACTOR.intake_agent, action, own), `${action} intake in city`).toBe(true);
      expect(can(ACTOR.intake_agent, action, { ...own, cityId: 'other-city' }), `${action} intake elsewhere`).toBe(false);
      expect(can(ACTOR.city_admin, action, own), `${action} city admin in city`).toBe(true);
      expect(can(ACTOR.city_admin, action, { ...own, cityId: 'other-city' }), `${action} city admin elsewhere`).toBe(false);
      expect(can(ACTOR.super_admin, action, own), `${action} super`).toBe(true);
      // Standard brokers (and premium ones), SubCity Admins, finance and customers are refused.
      expect(can(actor({ id: 'sb', role: 'local_broker', isPremiumBroker: false }), action, own), `${action} standard broker`).toBe(false);
      expect(can(ACTOR.property_side, action, own), `${action} premium broker`).toBe(false);
      expect(can(ACTOR.subcity_admin, action, own), `${action} subcity admin`).toBe(false);
      expect(can(ACTOR.city_finance, action, own), `${action} finance`).toBe(false);
    }
  });

  it('gives a standard broker no custody and no close', () => {
    // A standard broker is never in `_agreement_capturers` (it is built from the
    // advisor, completed-showing executors and `_designated_closer`, all of which
    // require premium for a broker), so the realistic resource omits them.
    const standard = actor({ id: 'sb', role: 'local_broker', isPremiumBroker: false });
    expect(can(standard, 'agreement.create', agreement)).toBe(false);
    expect(can(standard, 'agreement.owner_signed', agreement)).toBe(false);
    expect(can(standard, 'deal.close', { ...agreement, designatedCloserId: 'sb' })).toBe(false);
    expect(can(standard, 'agreement_code.hold', {})).toBe(false);
  });

  it('allocates code custody to the four roles that execute or close', () => {
    for (const column of ['advisor', 'subcity_admin', 'city_admin'] as Column[]) {
      expect(can(ACTOR[column], 'agreement_code.hold', {}), column).toBe(true);
    }
    expect(can(ACTOR.property_side, 'agreement_code.hold', {})).toBe(true);
    expect(can(ACTOR.intake_agent, 'agreement_code.hold', {})).toBe(false);
    expect(can(ACTOR.super_admin, 'agreement_code.hold', {})).toBe(false);
  });

  it('keeps code administration with City Admin (own city) and Super Admin', () => {
    for (const action of ['agreement_code.issue', 'agreement_code.allocate', 'agreement_code.void'] as Action[]) {
      expect(can(ACTOR.city_admin, action, { cityId: CITY }), action).toBe(true);
      expect(can(ACTOR.city_admin, action, { cityId: 'city-Z' }), action).toBe(false);
      expect(can(ACTOR.super_admin, action, {}), action).toBe(true);
      expect(can(ACTOR.subcity_admin, action, { cityId: CITY, subCityId: SUBCITY }), action).toBe(false);
      expect(can(ACTOR.advisor, action, { cityId: CITY }), action).toBe(false);
    }
  });
});

describe('requirement ownership and status-scoped grants', () => {
  const base: ResourceScope = { cityId: CITY, subCityId: SUBCITY, currentAdvisorId: 'adv' };

  it('gives intake the criteria only while new/qualifying', () => {
    for (const status of ['new', 'qualifying'] as const) {
      expect(can(ACTOR.intake_agent, 'requirement.update_criteria', { ...base, requirementStatus: status })).toBe(true);
    }
    for (const status of ['active', 'paused', 'fulfilled', 'cancelled', 'expired'] as const) {
      expect(can(ACTOR.intake_agent, 'requirement.update_criteria', { ...base, requirementStatus: status })).toBe(false);
    }
  });

  it('gives the owning advisor the criteria only while active/paused', () => {
    for (const status of ['active', 'paused'] as const) {
      expect(can(ACTOR.advisor, 'requirement.update_criteria', { ...base, requirementStatus: status })).toBe(true);
    }
    for (const status of ['new', 'qualifying', 'fulfilled', 'cancelled', 'expired'] as const) {
      expect(can(ACTOR.advisor, 'requirement.update_criteria', { ...base, requirementStatus: status })).toBe(false);
    }
  });

  it('gives the previous advisor nothing after a reassignment', () => {
    const previous = actor({ id: 'adv-old', role: 'advisor', cityIds: [CITY], subCityIds: [SUBCITY] });
    const moved: ResourceScope = { ...base, currentAdvisorId: 'adv-new', requirementStatus: 'active' };
    for (const action of [
      'requirement.read',
      'requirement.update_criteria',
      'requirement.pause',
      'shortlist.write',
      'activity.log',
      'showing.book',
      'offer.draft',
    ] as Action[]) {
      expect(can(previous, action, moved), action).toBe(false);
    }
  });

  it('lets intake reassign only around a blocked or revoked advisor', () => {
    const intake = ACTOR.intake_agent;
    expect(can(intake, 'requirement.reassign', { ...base, currentAdvisorStatus: 'active' })).toBe(false);
    expect(can(intake, 'requirement.reassign', { ...base, currentAdvisorStatus: 'blocked' })).toBe(true);
    expect(can(intake, 'requirement.reassign', { ...base, currentAdvisorStatus: 'revoked' })).toBe(true);
    // …and never outside its own cities.
    expect(can(intake, 'requirement.reassign', { ...base, cityId: 'city-Z', currentAdvisorStatus: 'revoked' })).toBe(false);
  });

  it('gives the advisor no self-reassignment', () => {
    expect(can(ACTOR.advisor, 'requirement.reassign', { ...base, currentAdvisorStatus: 'active' })).toBe(false);
  });

  it('lets a SubCity Admin reassign the advisors of their own sub-city only', () => {
    const sca = ACTOR.subcity_admin;
    expect(can(sca, 'requirement.reassign', { ...base, currentAdvisorSubCityId: SUBCITY })).toBe(true);
    expect(can(sca, 'requirement.reassign', { ...base, currentAdvisorSubCityId: 'sc-Z1' })).toBe(false);
  });

  it('reserves fulfill and expire for the system', () => {
    for (const column of COLUMNS) {
      expect(can(ACTOR[column], 'requirement.fulfill', {}), column).toBe(false);
      expect(can(ACTOR[column], 'requirement.expire', {}), column).toBe(false);
    }
    const everything: ResourceScope = {
      cityId: CITY,
      subCityId: SUBCITY,
      currentAdvisorId: 'sa',
      customerProfileId: 'sa',
      executorId: 'sa',
      requirementStatus: 'active',
    };
    expect(can(ACTOR.super_admin, 'requirement.fulfill', everything)).toBe(false);
  });

  it('lets the customer cancel their own requirement and nobody else’s', () => {
    expect(can(ACTOR.customer, 'requirement.cancel', { ...base, customerProfileId: 'cust' })).toBe(true);
    expect(can(ACTOR.customer, 'requirement.cancel', { ...base, customerProfileId: 'cust-2' })).toBe(false);
  });

  it('routes customer creation through the entry RPCs, not this matrix', () => {
    for (const action of ['customer.create', 'customer.find', 'requirement.create'] as Action[]) {
      expect(can(ACTOR.customer, action, { customerProfileId: 'cust' }), action).toBe(false);
    }
  });

  it('does not let a customer self-book a showing (D2)', () => {
    expect(can(ACTOR.customer, 'showing.book', { ...base, customerProfileId: 'cust' })).toBe(false);
  });

  it('lets the customer cancel their showing only before it starts', () => {
    const own: ResourceScope = { ...base, customerProfileId: 'cust' };
    for (const status of ['requested', 'confirmed'] as const) {
      expect(can(ACTOR.customer, 'showing.cancel', { ...own, showingStatus: status })).toBe(true);
    }
    for (const status of ['in_progress', 'completed', 'cancelled', 'no_show'] as const) {
      expect(can(ACTOR.customer, 'showing.cancel', { ...own, showingStatus: status })).toBe(false);
    }
    expect(can(ACTOR.customer, 'showing.cancel', own)).toBe(false);
  });

  it('completes a follow-up only for its assignee', () => {
    expect(can(ACTOR.advisor, 'follow_up.complete', { ...base, assigneeId: 'adv' })).toBe(true);
    expect(can(ACTOR.advisor, 'follow_up.complete', { ...base, assigneeId: 'intake' })).toBe(false);
    expect(can(ACTOR.intake_agent, 'follow_up.complete', { ...base, assigneeId: 'intake' })).toBe(true);
    expect(can(ACTOR.intake_agent, 'follow_up.complete', { ...base, assigneeId: 'adv' })).toBe(false);
  });
});

describe('scope is fail-closed', () => {
  it('denies a city-scoped role when the resource has no city', () => {
    expect(can(ACTOR.city_admin, 'customer.read', { subCityId: SUBCITY })).toBe(false);
    expect(can(ACTOR.intake_agent, 'inquiry.handle', {})).toBe(false);
    expect(can(ACTOR.city_finance, 'requirement.read', { cityId: CITY })).toBe(false);
  });

  it('denies a sub-city-scoped role when the resource has no sub-city', () => {
    expect(can(ACTOR.subcity_admin, 'customer.read', { cityId: CITY })).toBe(false);
    expect(can(ACTOR.subcity_admin, 'showing.flag_bypass', { cityId: CITY })).toBe(false);
  });

  it('keeps super_admin unscoped', () => {
    expect(can(ACTOR.super_admin, 'customer.read', {})).toBe(true);
    expect(can(ACTOR.super_admin, 'customer.merge', {})).toBe(true);
  });

  it('keeps intake_agent to its own cities and out of advisor negotiations (defect §6.8)', () => {
    const intake = actor({ id: 'cca', role: 'intake_agent', cityIds: [CITY] });
    expect(can(intake, 'inquiry.handle', { cityId: CITY })).toBe(true);
    expect(can(intake, 'inquiry.handle', { cityId: 'city-Z' })).toBe(false);
    expect(can(intake, 'offer.customer_side_respond', { cityId: CITY, currentAdvisorId: 'cca' })).toBe(false);
    expect(can(intake, 'offer.draft', { cityId: CITY, currentAdvisorId: 'cca' })).toBe(false);
  });

  it('gives city_finance reads only on deal-linked rows', () => {
    expect(can(ACTOR.city_finance, 'offer.read', { cityId: CITY, dealLinked: true })).toBe(true);
    expect(can(ACTOR.city_finance, 'offer.read', { cityId: CITY, dealLinked: false })).toBe(false);
    expect(can(ACTOR.city_finance, 'offer.read', { cityId: CITY })).toBe(false);
  });

  it('gives finance the verification actions and nothing operational', () => {
    for (const action of ['deal.verify', 'deal.reject', 'deal.finance'] as Action[]) {
      expect(can(ACTOR.city_finance, action, {}), action).toBe(true);
      expect(can(ACTOR.city_admin, action, { cityId: CITY }), action).toBe(false);
      expect(can(ACTOR.subcity_admin, action, { cityId: CITY, subCityId: SUBCITY }), action).toBe(false);
    }
    expect(can(ACTOR.city_finance, 'requirement.cancel', { cityId: CITY })).toBe(false);
    expect(can(ACTOR.city_finance, 'deal.close', { cityId: CITY, designatedCloserId: 'fin' })).toBe(false);
  });

  it('reads a customer for an advisor who owns any of their requirements', () => {
    expect(can(ACTOR.advisor, 'customer.read', { currentAdvisorIds: ['adv-2', 'adv'] })).toBe(true);
    expect(can(ACTOR.advisor, 'customer.read', { currentAdvisorIds: ['adv-2'] })).toBe(false);
  });
});

describe('assertCan / forbidden', () => {
  it('returns without throwing when allowed', () => {
    expect(() => assertCan(ACTOR.super_admin, 'customer.merge', {})).not.toThrow();
  });

  it('throws a FORBIDDEN PermissionDeniedError when denied', () => {
    let caught: unknown;
    try {
      assertCan(ACTOR.advisor, 'deal.close', { designatedCloserId: 'adv' });
    } catch (e) {
      caught = e;
    }
    expect(isPermissionDenied(caught)).toBe(true);
    const e = caught as import('../domain/permissions').PermissionDeniedError;
    expect(e.action).toBe('deal.close');
    expect(e.appError.code).toBe('FORBIDDEN');
    expect(e.appError.status).toBe(403);
  });

  it('carries a caller-supplied detail through', () => {
    const e = forbidden('showing.start', 'not_executor');
    expect(e.code).toBe('FORBIDDEN');
    expect(e.message).toBe('not_executor');
    expect(() => assertCan(ACTOR.customer, 'showing.start', {}, 'not_executor')).toThrow('not_executor');
  });

  it('names the matrix row in the default message', () => {
    expect(forbidden('customer.merge').message).toContain(PERMISSION_MATRIX['customer.merge'].label);
  });
});

describe('column sets', () => {
  it('partitions the nine columns into role and relational', () => {
    expect([...ROLE_COLUMNS, ...RELATIONAL_COLUMNS].sort()).toEqual([...COLUMNS].sort());
  });
});
