/**
 * Phase 2.7's no-database half for `domain/offers.ts`: the vocabularies, the queue
 * scope and filters, the authorization decisions (D4 above all), and the ghost
 * ladder's writers against a stub transaction.
 *
 * The SQL those wrappers call — `_apply_offer_response`, `respond_offer_on_behalf`,
 * `draft_offer`, `submit_offer_on_behalf` — is in `offers.db.test.ts`; this suite
 * proves the TypeScript refuses first, and with the right code, so "an advisor never
 * speaks for the property side" never depends on the database being reachable.
 */

import { describe, it, expect, vi } from 'vitest';

import type { Actor } from '../domain/permissions';
import { isPermissionDenied } from '../domain/permissions';
import {
  GHOST_EXIT_ATTEMPTS,
  GHOST_EXIT_DAYS,
  OFFER_QUEUE_FILTERS,
  awaitingOf,
  draftOffer,
  exitGhostOffer,
  findGhostIdentityMatches,
  getOffersQueue,
  isOfferQueueFilter,
  logGhostCallAttempt,
  offerFilterWhere,
  offerIsGhost,
  offerIsLive,
  offerScopeWhere,
  propertySideTurn,
  resolveGhostOffPlatform,
  respondOnBehalf,
  submitOnBehalf,
  type OfferFacts,
  type RespondOnBehalfInput,
} from '../domain/offers';

const advisor: Actor = { id: 'adv', role: 'advisor', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const otherAdvisor: Actor = { id: 'adv2', role: 'advisor', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const subAdmin: Actor = { id: 'sa', role: 'subcity_admin', assignmentStatus: 'active', cityIds: ['c1'], subCityIds: ['s1'] };
const cityAdmin: Actor = { id: 'ca', role: 'city_admin', assignmentStatus: 'active', cityIds: ['c1'] };
const superAdmin: Actor = { id: 'su', role: 'super_admin', assignmentStatus: 'active' };
const intake: Actor = { id: 'in', role: 'intake_agent', assignmentStatus: 'active', cityIds: ['c1'] };
const farIntake: Actor = { id: 'in2', role: 'intake_agent', assignmentStatus: 'active', cityIds: ['c2'] };
const finance: Actor = { id: 'fin', role: 'city_finance', assignmentStatus: 'active', cityIds: ['c1'] };
const blockedAdvisor: Actor = { ...advisor, assignmentStatus: 'blocked' };
const blockedAdvisorRevoked: Actor = { ...advisor, assignmentStatus: 'revoked' };

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? (isPermissionDenied(e) ? 'FORBIDDEN' : String(e));
  }
  throw new Error('expected a rejection');
};

/** What `offerFacts` selects, as a row. */
const offerRow = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  listing_id: 'l1',
  requirement_id: 'r1',
  customer_id: 'cu1',
  status: 'awaiting_owner',
  status_v2: 'submitted',
  ghost_at: null,
  listing: { owner_id: 'owner', local_broker_id: null, sub_city_id: 's1', sub_city: { city_id: 'c1' } },
  customer: { profile_id: 'cust' },
  requirement: { current_advisor_id: 'adv', status: 'active' },
  ...over,
});

/** A stub Db: `offer.findUnique` answers `row`, everything else is a spy. */
function stubDb(row: ReturnType<typeof offerRow> | null, opts: { attempts?: number; ghostRow?: unknown } = {}) {
  const calls: string[] = [];
  const spy = <T>(name: string, value: T) => vi.fn(async (..._a: unknown[]) => { calls.push(name); return value; });
  const db = {
    offer: {
      findUnique: vi.fn(async () => row),
      findMany: vi.fn(async () => []),
    },
    callCenterOnBehalfAction: { create: spy('action.create', {}), count: spy('action.count', opts.attempts ?? 1) },
    activity: { create: spy('activity.create', {}) },
    inAppNotification: { create: spy('notify.create', {}) },
    auditLog: { createMany: spy('audit.createMany', { count: 1 }), create: spy('audit.create', {}) },
    listing: {
      updateMany: spy('listing.updateMany', { count: 1 }),
      update: spy('listing.update', {}),
      findUnique: vi.fn(async () => ({ purpose: 'rent' })),
    },
    $queryRaw: vi.fn(async () => { calls.push('queryRaw'); return [opts.ghostRow ?? { status_v2: 'submitted', ghost_at: new Date() }]; }),
    $executeRaw: vi.fn(async (..._a: unknown[]) => { calls.push('executeRaw'); return 1; }),
    $transaction: vi.fn(),
  };
  // `inTx(db, fn)` runs `fn(db)` directly when handed a db.
  return { db: db as never, calls, raw: db };
}

describe('vocabularies', () => {
  it('has the five queue filters the plan names', () => {
    expect([...OFFER_QUEUE_FILTERS]).toEqual(['awaiting_customer', 'awaiting_property', 'ghost', 'accepted', 'closed']);
    expect(isOfferQueueFilter('ghost')).toBe(true);
    expect(isOfferQueueFilter('toString')).toBe(false);
    expect(isOfferQueueFilter(undefined)).toBe(false);
  });

  it('keeps the ghost thresholds the cron and the third dial share', () => {
    expect(GHOST_EXIT_ATTEMPTS).toBe(3);
    expect(GHOST_EXIT_DAYS).toBe(5);
  });

  it('says whose move it is from the status, and nobody’s once it is over', () => {
    expect(awaitingOf('submitted')).toBe('property');
    expect(awaitingOf('countered')).toBe('customer');
    expect(awaitingOf('draft')).toBe('customer');
    for (const over of ['accepted', 'rejected', 'withdrawn', 'expired', 'fell_through'] as const) {
      expect(awaitingOf(over)).toBeNull();
    }
  });
});

describe('queue filters and scope', () => {
  it('treats a ghost as ghost_at, so the two waiting filters exclude it', () => {
    expect(offerFilterWhere('awaiting_property')).toEqual({ status_v2: 'submitted', ghost_at: null });
    expect(offerFilterWhere('awaiting_customer')).toEqual({ status_v2: { in: ['draft', 'countered'] }, ghost_at: null });
    expect(offerFilterWhere('ghost')).toEqual({ status_v2: { in: ['submitted', 'countered'] }, ghost_at: { not: null } });
    expect(offerFilterWhere('accepted')).toEqual({ status_v2: 'accepted' });
    expect(offerFilterWhere('closed')).toEqual({ status_v2: { in: ['rejected', 'withdrawn', 'expired', 'fell_through'] } });
  });

  it('scopes an advisor by REQUIREMENT, never by offers.assigned_advisor_id', () => {
    expect(offerScopeWhere(advisor)).toEqual({ requirement: { current_advisor_id: 'adv' } });
    expect(JSON.stringify(offerScopeWhere(advisor))).not.toContain('assigned_advisor');
  });

  it('gives intake only the property-side ghosts in its cities', () => {
    expect(offerScopeWhere(intake)).toEqual({
      status_v2: 'submitted',
      ghost_at: { not: null },
      listing: { sub_city: { city_id: { in: ['c1'] } } },
    });
    // No cities means no rows, never "all".
    expect(offerScopeWhere({ ...intake, cityIds: [] })).toMatchObject({ listing: { sub_city: { city_id: { in: [] } } } });
  });

  it('scopes admins by their sub-city / city, and super_admin by nothing', () => {
    expect(offerScopeWhere(subAdmin)).toEqual({ listing: { sub_city_id: { in: ['s1'] } } });
    expect(offerScopeWhere(cityAdmin)).toEqual({ listing: { sub_city: { city_id: { in: ['c1'] } } } });
    expect(offerScopeWhere(superAdmin)).toEqual({});
  });

  it('has no queue for a role with no offer surface', () => {
    expect(offerScopeWhere({ id: 'x', role: 'tenant', assignmentStatus: 'active' } as Actor)).toBeNull();
  });

  it('refuses the queue to finance, and queries the actor’s scope with the filter for everyone else', async () => {
    // Finance may read a deal-linked offer (the matrix) but has no offers QUEUE: the
    // domain refuses with the bare code rather than returning an empty list.
    expect(await code(getOffersQueue(finance, {}, stubDb(null).db))).toBe('forbidden');
    expect(await code(getOffersQueue(blockedAdvisorRevoked, {}, stubDb(null).db))).toBe('FORBIDDEN');

    const { db, raw } = stubDb(null);
    await getOffersQueue(advisor, { filter: 'ghost' }, db);
    const arg = (raw.offer.findMany.mock.calls[0] as unknown[])[0] as { where: { AND: unknown[] }; take: number };
    expect(arg.where.AND).toEqual([{ requirement: { current_advisor_id: 'adv' } }, offerFilterWhere('ghost')]);
    expect(arg.take).toBe(500);
  });
});

describe('offer predicates', () => {
  const f = (over: Partial<OfferFacts> = {}): OfferFacts => ({
    id: 'o1', listingId: 'l1', requirementId: 'r1', customerId: 'cu1', customerProfileId: 'cust',
    statusV2: 'submitted', legacyStatus: 'awaiting_owner', ghostAt: null, listingResponderId: 'owner',
    cityId: 'c1', subCityId: 's1', currentAdvisorId: 'adv', requirementStatus: 'active', ...over,
  });

  it('is live while submitted or countered; a draft and a finished offer are not', () => {
    expect(offerIsLive(f())).toBe(true);
    expect(offerIsLive(f({ statusV2: 'countered' }))).toBe(true);
    for (const s of ['draft', 'accepted', 'rejected', 'withdrawn', 'expired', 'fell_through'] as const) {
      expect(offerIsLive(f({ statusV2: s }))).toBe(false);
    }
  });

  it('falls back to the legacy column only for a row with no status_v2', () => {
    expect(offerIsLive(f({ statusV2: null, legacyStatus: 'ghost' }))).toBe(true);
    expect(offerIsLive(f({ statusV2: null, legacyStatus: 'accepted' }))).toBe(false);
  });

  it('takes the turn from status_v2 alone', () => {
    expect(propertySideTurn(f({ statusV2: 'submitted' }))).toBe(true);
    expect(propertySideTurn(f({ statusV2: 'countered' }))).toBe(false);
  });

  it('is a ghost only when ghost_at is set on a live, non-draft offer', () => {
    expect(offerIsGhost(f({ ghostAt: new Date() }))).toBe(true);
    expect(offerIsGhost(f())).toBe(false);
    expect(offerIsGhost(f({ ghostAt: new Date(), statusV2: 'draft' }))).toBe(false);
    expect(offerIsGhost(f({ ghostAt: new Date(), statusV2: 'accepted' }))).toBe(false);
  });
});

describe('respondOnBehalf — D4', () => {
  const base: RespondOnBehalfInput = {
    offerId: 'o1', onBehalfOf: 'owner', action: 'accept', callOutcome: 'reached_continuing', verbalConsent: 'yes, on the call',
  };

  it('an advisor can never act for the property side, with the code the clients map copy for', async () => {
    const { db, calls } = stubDb(offerRow());
    expect(await code(respondOnBehalf(base, advisor, db))).toBe('advisor_cannot_act_for_property_side');
    // …even on their own requirement’s offer, and before any SQL is asked.
    expect(calls).toEqual([]);
  });

  it('refuses the property side to intake outside its city, and to a customer-side actor', async () => {
    expect(await code(respondOnBehalf(base, farIntake, stubDb(offerRow()).db))).toBe('FORBIDDEN');
    expect(await code(respondOnBehalf(base, finance, stubDb(offerRow()).db))).toBe('FORBIDDEN');
  });

  it('refuses the customer side to anyone but that requirement’s advisor', async () => {
    const mine = { ...base, onBehalfOf: 'tenant' as const };
    expect(await code(respondOnBehalf(mine, otherAdvisor, stubDb(offerRow()).db))).toBe('FORBIDDEN');
    expect(await code(respondOnBehalf(mine, intake, stubDb(offerRow()).db))).toBe('FORBIDDEN');
    expect(await code(respondOnBehalf(mine, blockedAdvisor, stubDb(offerRow()).db))).toBe('FORBIDDEN');
  });

  it('validates the call before it looks at the offer', async () => {
    const { db, raw } = stubDb(offerRow());
    expect(await code(respondOnBehalf({ ...base, action: 'bogus' as never }, intake, db))).toBe('invalid_action');
    expect(await code(respondOnBehalf({ ...base, onBehalfOf: 'nobody' as never }, intake, db))).toBe('invalid_party');
    expect(await code(respondOnBehalf({ ...base, callOutcome: 'bogus' as never }, intake, db))).toBe('invalid_call_outcome');
    expect(await code(respondOnBehalf({ ...base, verbalConsent: '   ' }, intake, db))).toBe('consent_required');
    expect(await code(respondOnBehalf({ ...base, action: 'counter' }, intake, db))).toBe('invalid_amount');
    expect(await code(respondOnBehalf({ ...base, action: 'counter', counterAmount: '12.345' }, intake, db))).toBe('invalid_amount');
    expect(raw.offer.findUnique).not.toHaveBeenCalled();
  });

  it('reports a missing offer as offer_not_found', async () => {
    expect(await code(respondOnBehalf(base, intake, stubDb(null).db))).toBe('offer_not_found');
  });
});

describe('draftOffer / submitOnBehalf', () => {
  const terms = {
    requirementId: 'r1', listingId: 'l1', amount: '9000', occupantCount: 2, moveInDate: '2030-01-01',
  };
  const reqDb = (over: Record<string, unknown> = {}) => ({
    propertyRequirement: {
      findUnique: vi.fn(async () => ({
        status: 'active', current_advisor_id: 'adv', city_id: 'c1', primary_sub_city_id: 's1', customer: { profile_id: 'cust' }, ...over,
      })),
    },
  }) as never;

  it('only the requirement’s own advisor drafts', async () => {
    expect(await code(draftOffer(terms, otherAdvisor, reqDb()))).toBe('FORBIDDEN');
    expect(await code(draftOffer(terms, intake, reqDb()))).toBe('FORBIDDEN');
    expect(await code(draftOffer(terms, blockedAdvisor, reqDb()))).toBe('FORBIDDEN');
  });

  it('keeps money a decimal string', async () => {
    expect(await code(draftOffer({ ...terms, amount: '9,000' }, advisor, reqDb()))).toBe('invalid_amount');
    expect(await code(draftOffer({ ...terms, amount: '' }, advisor, reqDb()))).toBe('invalid_amount');
  });

  it('a missing requirement is requirement_not_found', async () => {
    const none = { propertyRequirement: { findUnique: vi.fn(async () => null) } } as never;
    expect(await code(draftOffer(terms, advisor, none))).toBe('requirement_not_found');
  });

  it('submitting on behalf needs recorded consent and the current advisor', async () => {
    const input = { ...terms, verbalConsent: '' };
    expect(await code(submitOnBehalf(input, advisor, reqDb()))).toBe('consent_required');
    expect(await code(submitOnBehalf({ ...input, verbalConsent: 'ok' }, otherAdvisor, reqDb()))).toBe('FORBIDDEN');
    expect(await code(submitOnBehalf({ ...input, verbalConsent: 'ok' }, intake, reqDb()))).toBe('FORBIDDEN');
  });
});

describe('the ghost ladder', () => {
  const ghost = { ghost_at: new Date('2030-01-01T00:00:00Z') };
  const call = { disposition: 'no_answer' as const };

  it('logs a dial on the on-behalf table (the one source of the count) and on the narrative', async () => {
    const { db, raw } = stubDb(offerRow(ghost), { attempts: 1 });
    const res = await logGhostCallAttempt('o1', call, 'ref-1', intake, db);
    expect(res).toEqual({ attempts: 1, expired: false });
    const action = (raw.callCenterOnBehalfAction.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(action.data).toMatchObject({
      agent_id: 'in', offer_id: 'o1', action_type: 'ghost_call_attempt', on_behalf_of: 'owner', call_reference: 'ref-1',
    });
    // The property side was rung, so it reads as outreach; the customer would be a call.
    const activity = (raw.activity.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(activity.data).toMatchObject({ customer_id: 'cu1', offer_id: 'o1', type: 'owner_outreach', disposition: null });
    expect(raw.$executeRaw).not.toHaveBeenCalled();
  });

  it('the third dial exits the ghost, flags the silent lister, and never touches the requirement', async () => {
    const { db, raw, calls } = stubDb(offerRow(ghost), { attempts: GHOST_EXIT_ATTEMPTS });
    const res = await logGhostCallAttempt('o1', call, undefined, intake, db);
    expect(res).toEqual({ attempts: 3, expired: true });
    expect(calls).toContain('executeRaw'); // _transition_offer(→expired, 'ghost_exit')
    expect(raw.listing.updateMany).toHaveBeenCalledTimes(1);
    const audit = (raw.auditLog.createMany.mock.calls[0] as unknown[])[0] as { data: Array<{ action: string }> };
    expect(audit.data.map((a) => a.action)).toEqual(['offer_ghost_expired', 'listing_flagged_reverification']);
    // The customer is told; the advisor is told; nobody writes a requirement.
    expect(raw.inAppNotification.create).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(raw.$executeRaw.mock.calls)).not.toContain('property_requirements');
  });

  it('does not flag the listing when it was the CUSTOMER who went quiet', async () => {
    const { db, raw } = stubDb(offerRow({ ...ghost, status_v2: 'countered' }), {
      attempts: 3,
      ghostRow: { status_v2: 'countered', ghost_at: new Date() },
    });
    const res = await logGhostCallAttempt('o1', call, undefined, advisor, db);
    expect(res.expired).toBe(true);
    expect(raw.listing.updateMany).not.toHaveBeenCalled();
    const audit = (raw.auditLog.createMany.mock.calls[0] as unknown[])[0] as { data: Array<{ action: string }> };
    expect(audit.data.map((a) => a.action)).toEqual(['offer_ghost_expired']);
  });

  it('an advisor chases their own customer, never the lister (D4)', async () => {
    const { db } = stubDb(offerRow(ghost)); // submitted = waiting on the property side
    expect(await code(logGhostCallAttempt('o1', call, undefined, advisor, db))).toBe('advisor_cannot_act_for_property_side');
    expect(await code(resolveGhostOffPlatform('o1', 'organic', 'closed', undefined, advisor, db))).toBe('advisor_cannot_act_for_property_side');
  });

  it('refuses an offer that is not a ghost, and an actor out of scope', async () => {
    expect(await code(logGhostCallAttempt('o1', call, undefined, intake, stubDb(offerRow()).db))).toBe('offer_not_ghost');
    expect(await code(logGhostCallAttempt('o1', call, undefined, farIntake, stubDb(offerRow(ghost)).db))).toBe('FORBIDDEN');
    expect(await code(logGhostCallAttempt('o1', call, undefined, finance, stubDb(offerRow(ghost)).db))).toBe('FORBIDDEN');
  });

  it('validates the disposition before it looks at the offer', async () => {
    const { db, raw } = stubDb(offerRow(ghost));
    expect(await code(logGhostCallAttempt('o1', { disposition: 'maybe' }, undefined, intake, db))).toBe('invalid_input');
    expect(await code(logGhostCallAttempt('o1', { disposition: 'connected' }, undefined, intake, db))).toBe('invalid_input');
    expect(raw.offer.findUnique).not.toHaveBeenCalled();
  });

  it('exitGhostOffer is a no-op when a party answered mid-sweep', async () => {
    for (const row of [
      { status_v2: 'accepted', ghost_at: null },
      { status_v2: 'submitted', ghost_at: null },
      { status_v2: 'draft', ghost_at: new Date() },
    ]) {
      const { db, raw } = stubDb(offerRow(), { ghostRow: row });
      expect(await exitGhostOffer(db, 'o1', { actorId: null, why: 'cron' })).toEqual({ expired: false });
      expect(raw.$executeRaw).not.toHaveBeenCalled();
    }
  });

  it('off-platform close needs a note, and moves the listing to the matching outside-platform status', async () => {
    expect(await code(resolveGhostOffPlatform('o1', 'organic', '  ', undefined, intake, stubDb(offerRow(ghost)).db))).toBe('note_required');

    const { db, raw } = stubDb(offerRow(ghost));
    await resolveGhostOffPlatform('o1', 'matched', 'rented via a friend', { kind: 'offer', id: 'o9' }, intake, db);
    expect((raw.listing.update.mock.calls[0] as unknown[])[0]).toMatchObject({ data: { status: 'rented_outside_platform' } });
    const audit = (raw.auditLog.create.mock.calls[0] as unknown[])[0] as { data: Record<string, unknown> };
    expect(audit.data).toMatchObject({ action: 'offer_closed_off_platform_matched', new_value: { matched: { kind: 'offer', id: 'o9' } } });
  });

  it('looks up identity matches by name or by the last nine digits, and returns nothing for an empty query', async () => {
    const { db, raw } = {
      db: {
        offer: { findMany: vi.fn(async () => [{ id: 'o2', customer: { full_name: 'Abebe', contacts: [{ value: '+251911000011' }] } }]) },
        inquiry: { findMany: vi.fn(async () => [{ id: 'i1', contact_name: 'Abebe K', contact_value: '+251911000011' }]) },
      } as never,
      raw: null,
    };
    void raw;
    expect(await findGhostIdentityMatches('l1', {}, intake, db)).toEqual([]);
    const hits = await findGhostIdentityMatches('l1', { phone: '0911 000 011' }, intake, db);
    expect(hits.map((h) => h.kind)).toEqual(['offer', 'inquiry']);
    const where = ((db as unknown as { offer: { findMany: { mock: { calls: unknown[][] } } } }).offer.findMany.mock.calls[0][0]) as {
      where: { customer: { OR: Array<{ contacts: { some: { value: { contains: string } } } }> } };
    };
    expect(where.where.customer.OR[0].contacts.some.value.contains).toBe('911000011');
    expect(await code(findGhostIdentityMatches('l1', { name: 'x' }, finance, db))).toBe('FORBIDDEN');
  });
});
