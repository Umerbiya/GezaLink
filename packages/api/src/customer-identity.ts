'use server';
/**
 * Customer identity resolution (Phase 2 — third-order review §17 Phase 2, §7;
 * first audit C1.2).
 *
 * WHAT THIS IS FOR, precisely. Cross-LISTING continuity, and nothing else.
 * Same-listing dedup is already solved in three independent places that this
 * module must not touch and does not need:
 *   • convertContactAttemptToLead's `dedupIdentity` — the same customer
 *     re-contacting the SAME listing converts onto the existing lead.
 *   • getContactAttemptDetail's `live_offer` check — contact + offer on the same
 *     listing surfaces the offer to the agent.
 *   • _attach_or_create_offer_lead's dedup query — the SQL-side equivalent.
 * What none of them can do is recognise the customer who contacted Listing A last
 * week and Listing B today (§19 Scenario 3), or link a guest's pre-signup rows to
 * the Profile they create afterwards (Scenario 9). That is this module's whole job.
 *
 * WHAT AN IDENTITY IS NOT. Not a verified "this is definitely one human". It is a
 * best-effort MATCHING SIGNAL, exactly as the second-order audit frames it.
 * Ethiopian phone numbers get shared — a household line, a broker's handset, a
 * mistyped digit — so this module never rejects, never blocks, and never merges
 * two existing identities. When the supplied signals point at more than one, it
 * picks the strongest and files a `customer_identity_merge_review` audit row for a
 * human. Merge/split UI stays deferred (§14).
 *
 * KEY SPACES. `phone` and `whatsapp` share one normalized space, because a
 * WhatsApp number IS a phone number: the same digits must resolve to the same
 * customer regardless of which channel the call center reached them on, while the
 * `channel` column preserves that provenance. `telegram` is a separate space
 * holding handles only — a Telegram account given as a phone number is stored
 * under a phone-shaped channel instead. Normalization itself lives in
 * ./customer-identity-keys.ts, which reuses the same normalizePhone() that writes
 * profiles.phone_number so identity keys and Profile phones can never disagree.
 *
 * FAILS SOFT, like resolveOwningAdvisorId. Every caller is a write path that must
 * succeed whether or not identity resolution does: a returning-customer nicety
 * must never be what stops an agent converting a lead. `null` means "no identity
 * — carry on", and every reader treats a null `customer_identity_id` as "not
 * linked", never as "new customer".
 *
 * Plain server-side module invoked from other server actions, same shape as
 * advisor-ownership.ts.
 */
import { prisma, type Prisma, type CustomerContactChannel } from '@Gezalink/database';
import { buildContactKeys, splitKeySpaces, type ContactKey } from './customer-identity-keys';

export interface ResolveCustomerIdentityInput {
  /** profiles.id, when the customer is authenticated. The strongest signal. */
  profileId?: string | null;
  /** Raw operator/system input — normalized here, never stored as given. */
  phone?: string | null;
  whatsapp?: string | null;
  telegram?: string | null;
  /** Who was acting, recorded on the ambiguity audit row. */
  actorId?: string | null;
}

/**
 * Resolve (or create) the CustomerIdentity for a set of contact signals, and
 * return its id.
 *
 * Ordered by signal strength — `profile_id` beats a phone-shaped key beats a
 * Telegram handle — because that is the order of how certain each signal is that
 * two rows are the same person.
 */
export async function resolveCustomerIdentity(
  input: ResolveCustomerIdentityInput,
): Promise<string | null> {
  try {
    // An authenticated customer's OWN profile phone is always a key, whether or not
    // the operator also typed one. This is what makes the guest→authenticated
    // bridge symmetric: a guest captured by phone yields an identity keyed on that
    // phone, and when the same person signs up, their profile phone matches that
    // existing key instead of creating a second identity. Resolved here, in the one
    // place, rather than at each call site.
    const profilePhone = input.profileId
      ? (
          await prisma.profile.findUnique({
            where: { id: input.profileId },
            select: { phone_number: true },
          })
        )?.phone_number ?? null
      : null;

    const keys = buildContactKeys({
      phone: input.phone,
      whatsapp: input.whatsapp,
      telegram: input.telegram,
    });
    // A profile phone that differs from a typed one is still this customer's own
    // number, so it is an additional key, never a replacement for what was typed.
    for (const extra of buildContactKeys({ phone: profilePhone })) {
      if (!keys.some((k) => k.channel === extra.channel && k.value === extra.value)) keys.push(extra);
    }

    // Nothing to key on. Common and expected: a guest tapping "Call GezaLink" on
    // the web leaves only a device_id, so the identity appears later, when the
    // agent actually captures a phone/WhatsApp/Telegram on the call.
    if (!input.profileId && keys.length === 0) return null;

    const { phoneShaped, telegramHandles } = splitKeySpaces(keys);

    const matchClauses: Prisma.CustomerIdentityWhereInput[] = [];
    if (input.profileId) matchClauses.push({ profile_id: input.profileId });
    if (phoneShaped.length) {
      matchClauses.push({ contact_points: { some: { value: { in: phoneShaped } } } });
    }
    if (telegramHandles.length) {
      matchClauses.push({
        contact_points: { some: { channel: 'telegram', value: { in: telegramHandles } } },
      });
    }

    const candidates = await prisma.customerIdentity.findMany({
      where: { OR: matchClauses },
      select: {
        id: true,
        profile_id: true,
        contact_points: { select: { channel: true, value: true } },
      },
      // Oldest first: when two identities tie on signal strength, the one that has
      // been accumulating history longest is the better home for new rows.
      orderBy: { created_at: 'asc' },
    });

    if (candidates.length === 0) {
      const created = await prisma.customerIdentity.create({
        data: {
          profile_id: input.profileId ?? null,
          contact_points: keys.length ? { create: keys } : undefined,
        },
        select: { id: true },
      });
      return created.id;
    }

    // Rank by strongest matching signal. A profile match is decisive — a Profile is
    // one person by construction.
    const ranked = [...candidates].sort((a, b) => signalRank(a, input, phoneShaped) - signalRank(b, input, phoneShaped));
    const chosen = ranked[0];

    if (candidates.length > 1) {
      // AMBIGUITY. Two identities claim these signals — a shared household line, a
      // mistyped digit, or a customer who has genuinely used two numbers. Merging
      // automatically is the one thing every audit forbids, because an over-merge
      // corrupts history irreversibly while leaving them split merely duplicates
      // effort. Pick the strongest, file it, move on. Deliberately NOT awaited
      // inside a transaction with the write below: an audit failure must not undo
      // a correct resolution.
      await recordMergeReview(chosen.id, candidates, input);
    }

    // Attach any keys this identity doesn't have yet, and link the Profile if this
    // is the first authenticated sighting. That single profile_id write is the
    // guest→authenticated bridge: every row already pointing at this identity
    // becomes reachable from the Profile with no per-row backfill.
    const existing = new Set(chosen.contact_points.map((c) => `${c.channel}:${c.value}`));
    const missing = keys.filter((k) => !existing.has(`${k.channel}:${k.value}`));
    const linkProfile = !!input.profileId && chosen.profile_id === null;

    if (missing.length || linkProfile) {
      await prisma.customerIdentity.update({
        where: { id: chosen.id },
        data: {
          ...(linkProfile ? { profile_id: input.profileId } : {}),
          // skipDuplicates: a concurrent resolution may have just added the same
          // key, and the unique index on (channel, value) would otherwise throw.
          ...(missing.length ? { contact_points: { createMany: { data: missing, skipDuplicates: true } } } : {}),
        },
      });
    }

    return chosen.id;
  } catch (e) {
    // A failed resolution must never fail the write path it was called from.
    console.error('[resolveCustomerIdentity] failed', e);
    return null;
  }
}

/** Lower is stronger. */
function signalRank(
  candidate: { profile_id: string | null; contact_points: Array<{ channel: CustomerContactChannel; value: string }> },
  input: ResolveCustomerIdentityInput,
  phoneShaped: string[],
): number {
  if (input.profileId && candidate.profile_id === input.profileId) return 0;
  if (candidate.contact_points.some((c) => c.channel !== 'telegram' && phoneShaped.includes(c.value))) return 1;
  return 2;
}

async function recordMergeReview(
  chosenId: string,
  candidates: Array<{ id: string }>,
  input: ResolveCustomerIdentityInput,
): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: 'customer_identity_merge_review',
        entity_type: 'customer_identity',
        entity_id: chosenId,
        actor_id: input.actorId ?? null,
        new_value: {
          chosen_identity_id: chosenId,
          candidate_identity_ids: candidates.map((c) => c.id),
          // The raw signals, not the normalized keys: a human adjudicating needs to
          // see what was actually typed to judge whether this is one person.
          signals: {
            profile_id: input.profileId ?? null,
            phone: input.phone ?? null,
            whatsapp: input.whatsapp ?? null,
            telegram: input.telegram ?? null,
          },
        },
        note:
          'Contact signals matched more than one customer identity. NOT merged — ' +
          'strongest signal used. Needs human adjudication.',
      },
    });
  } catch (e) {
    console.error('[resolveCustomerIdentity] failed to record merge review', e);
  }
}

// ── Qualification carry-forward ───────────────────────────────────────────────

/**
 * How far back a previous qualification may be reused as a seed.
 *
 * Qualification facts go stale: a move-in date stated four months ago is no longer
 * a statement about now. 90 days is the practical rental-search window — long
 * enough that a customer browsing several listings over weeks is recognised,
 * short enough that nothing ancient is put in front of an agent as if current.
 * Values are always rendered as "confirm, don't re-collect", so staleness inside
 * the window is surfaced to a human rather than hidden.
 */
// NOT exported: this file is 'use server', where Next.js permits only async
// function exports (every sibling action module exports types and functions only).
const QUALIFICATION_CARRY_FORWARD_DAYS = 90;

export interface CarriedQualification {
  /** The lead these values came from — stored as provenance on the new lead. */
  source_lead_id: string;
  desired_move_in_date: Date | null;
  occupant_count: number | null;
  qualification_notes: string | null;
}

/**
 * Find a previous qualification for this customer worth seeding onto a NEW lead
 * (third-order review §8, §17 Phase 2).
 *
 * Scoped to a DIFFERENT listing on purpose. Same-listing repetition is already
 * handled upstream by `convertContactAttemptToLead`'s dedup, which converts onto
 * the existing lead instead of creating a second one — so by the time this runs on
 * the create branch, "same listing" cannot be the case, and excluding it keeps
 * this function honest about being the cross-listing half.
 *
 * NOT carried, deliberately:
 *   • `budget_confirmed` — an assertion against ONE listing's price, which differs
 *     per listing. Carrying it true would let a lead reach `qualified` with nobody
 *     ever confirming affordability against the new price.
 *   • `qualified_at` / `qualified_by_id` — the historical fact of an interview that
 *     did happen, on another lead. Leaving them null is what makes
 *     `qualification_source_lead_id != null && qualified_at == null` mean exactly
 *     "carried over, not yet confirmed", and keeps the new lead's status `new` so
 *     funnel reporting is unaffected.
 *
 * Returns null when there is nothing to carry — no identity, no prior qualified
 * lead, or none recent enough.
 */
export async function resolveCarriedQualification(input: {
  customerIdentityId: string | null | undefined;
  /** The listing the new lead is for; its own prior leads are not a source. */
  excludeListingId: string;
}): Promise<CarriedQualification | null> {
  if (!input.customerIdentityId) return null;

  try {
    const cutoff = new Date(Date.now() - QUALIFICATION_CARRY_FORWARD_DAYS * 24 * 60 * 60 * 1000);

    const source = await prisma.lead.findFirst({
      where: {
        customer_identity_id: input.customerIdentityId,
        listing_id: { not: input.excludeListingId },
        qualified_at: { not: null, gte: cutoff },
      },
      orderBy: { qualified_at: 'desc' },
      select: {
        id: true,
        desired_move_in_date: true,
        occupant_count: true,
        qualification_notes: true,
      },
    });
    if (!source) return null;

    return {
      source_lead_id: source.id,
      desired_move_in_date: source.desired_move_in_date,
      occupant_count: source.occupant_count,
      qualification_notes: source.qualification_notes,
    };
  } catch (e) {
    // Carry-forward is a convenience. Failing it must never fail the conversion.
    console.error('[resolveCarriedQualification] failed', e);
    return null;
  }
}
