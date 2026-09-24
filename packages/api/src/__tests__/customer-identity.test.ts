import { describe, it, expect, beforeEach, vi } from 'vitest';

// Customer identity resolution + qualification carry-forward (Phase 2 of
// doc/crm_domain_architecture_third_order_review_sep23.md §17).
//
// These pin the behaviours that make identity SAFE rather than merely present:
// the guest→authenticated bridge is a single write, two matching identities are
// never merged automatically, and carry-forward copies exactly the three
// customer-level facts — never budget_confirmed, and never from the same listing.

const identityFindMany = vi.fn();
const identityCreate = vi.fn();
const identityUpdate = vi.fn();
const profileFindUnique = vi.fn();
const leadFindFirst = vi.fn();
const auditCreate = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    customerIdentity: {
      findMany: (...a: unknown[]) => identityFindMany(...a),
      create: (...a: unknown[]) => identityCreate(...a),
      update: (...a: unknown[]) => identityUpdate(...a),
    },
    profile: { findUnique: (...a: unknown[]) => profileFindUnique(...a) },
    lead: { findFirst: (...a: unknown[]) => leadFindFirst(...a) },
    auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
  },
}));

const { resolveCustomerIdentity, resolveCarriedQualification } = await import('../customer-identity');

beforeEach(() => {
  vi.clearAllMocks();
  profileFindUnique.mockResolvedValue(null);
  identityFindMany.mockResolvedValue([]);
  identityCreate.mockResolvedValue({ id: 'new-identity' });
  identityUpdate.mockResolvedValue({});
  auditCreate.mockResolvedValue({});
});

describe('resolveCustomerIdentity', () => {
  it('returns null when there is nothing to key on', async () => {
    // The normal guest case on the web: a "Call GezaLink" tap records only a
    // device id, so the identity legitimately appears later, on the call.
    expect(await resolveCustomerIdentity({})).toBeNull();
    expect(await resolveCustomerIdentity({ phone: 'not a phone' })).toBeNull();
    expect(identityCreate).not.toHaveBeenCalled();
  });

  it('creates one identity with normalized keys on a first sighting', async () => {
    const id = await resolveCustomerIdentity({ phone: '0911234567' });
    expect(id).toBe('new-identity');
    expect(identityCreate).toHaveBeenCalledTimes(1);
    expect(identityCreate.mock.calls[0][0].data.contact_points.create).toEqual([
      { channel: 'phone', value: '+251911234567' },
    ]);
  });

  it('is idempotent — the same phone twice resolves to the same identity, not a second one', async () => {
    // The audits' stated acceptance criterion for this helper (C1.2).
    identityFindMany.mockResolvedValue([
      { id: 'existing', profile_id: null, contact_points: [{ channel: 'phone', value: '+251911234567' }] },
    ]);
    expect(await resolveCustomerIdentity({ phone: '0911234567' })).toBe('existing');
    // Nothing to add and no profile to link, so no write at all.
    expect(identityCreate).not.toHaveBeenCalled();
    expect(identityUpdate).not.toHaveBeenCalled();
  });

  it('matches a WhatsApp number against a stored phone — one key space', async () => {
    // Same digits are the same customer regardless of the channel that captured
    // them; the channel only records provenance.
    identityFindMany.mockResolvedValue([
      { id: 'existing', profile_id: null, contact_points: [{ channel: 'phone', value: '+251911234567' }] },
    ]);
    expect(await resolveCustomerIdentity({ whatsapp: '0911234567' })).toBe('existing');
    // The whatsapp channel row is added as new provenance on the same identity.
    expect(identityUpdate.mock.calls[0][0].data.contact_points.createMany.data).toEqual([
      { channel: 'whatsapp', value: '+251911234567' },
    ]);
  });

  it('keeps a Telegram handle in its own key space', async () => {
    await resolveCustomerIdentity({ telegram: '@abebe_k' });
    expect(identityCreate.mock.calls[0][0].data.contact_points.create).toEqual([
      { channel: 'telegram', value: 'abebe_k' },
    ]);
  });

  it('bridges guest → authenticated with a single profile_id write', async () => {
    // §19 Scenario 9. The guest's prior rows already point at this identity, so
    // setting profile_id links all of them at once — no per-row backfill.
    profileFindUnique.mockResolvedValue({ phone_number: '+251911234567' });
    identityFindMany.mockResolvedValue([
      { id: 'guest-identity', profile_id: null, contact_points: [{ channel: 'phone', value: '+251911234567' }] },
    ]);

    expect(await resolveCustomerIdentity({ profileId: 'profile-1' })).toBe('guest-identity');
    expect(identityUpdate).toHaveBeenCalledTimes(1);
    expect(identityUpdate.mock.calls[0][0]).toMatchObject({
      where: { id: 'guest-identity' },
      data: { profile_id: 'profile-1' },
    });
  });

  it('seeds the profile’s own phone as a key even when none was typed', async () => {
    // Without this the bridge is one-directional: a guest identity keyed on a
    // phone could never be found from a Profile resolved with no phone argument.
    profileFindUnique.mockResolvedValue({ phone_number: '+251911234567' });
    await resolveCustomerIdentity({ profileId: 'profile-1' });
    expect(identityCreate.mock.calls[0][0].data.contact_points.create).toEqual([
      { channel: 'phone', value: '+251911234567' },
    ]);
  });

  it('never re-points an identity that is already linked to another profile', async () => {
    profileFindUnique.mockResolvedValue({ phone_number: '+251911234567' });
    identityFindMany.mockResolvedValue([
      { id: 'i1', profile_id: 'someone-else', contact_points: [{ channel: 'phone', value: '+251911234567' }] },
    ]);
    await resolveCustomerIdentity({ profileId: 'profile-1' });
    // A shared household phone must not steal another person's identity row.
    const wrote = identityUpdate.mock.calls[0]?.[0]?.data ?? {};
    expect(wrote).not.toHaveProperty('profile_id');
  });

  it('NEVER merges when two identities match — files an audit row instead', async () => {
    // The one thing every audit forbids: an over-merge corrupts history
    // irreversibly, whereas leaving two records merely duplicates effort.
    identityFindMany.mockResolvedValue([
      { id: 'i1', profile_id: null, contact_points: [{ channel: 'phone', value: '+251911234567' }] },
      { id: 'i2', profile_id: 'p2', contact_points: [{ channel: 'telegram', value: 'abebe_k' }] },
    ]);

    const id = await resolveCustomerIdentity({
      profileId: 'p2', phone: '0911234567', telegram: '@abebe_k', actorId: 'agent-1',
    });

    // Strongest signal wins: the profile match.
    expect(id).toBe('i2');
    expect(auditCreate).toHaveBeenCalledTimes(1);
    const row = auditCreate.mock.calls[0][0].data;
    expect(row.action).toBe('customer_identity_merge_review');
    expect(row.entity_type).toBe('customer_identity');
    expect(row.actor_id).toBe('agent-1');
    expect(row.new_value.candidate_identity_ids).toEqual(['i1', 'i2']);
    // No identity was deleted or re-parented anywhere.
    expect(identityCreate).not.toHaveBeenCalled();
  });

  it('fails soft — a DB error returns null instead of breaking the caller', async () => {
    // Every call site is a write path that must succeed regardless.
    identityFindMany.mockRejectedValue(new Error('db down'));
    expect(await resolveCustomerIdentity({ phone: '0911234567' })).toBeNull();
  });
});

describe('resolveCarriedQualification', () => {
  it('returns null without an identity — nothing to carry from', async () => {
    expect(await resolveCarriedQualification({ customerIdentityId: null, excludeListingId: 'L1' })).toBeNull();
    expect(leadFindFirst).not.toHaveBeenCalled();
  });

  it('looks only at OTHER listings, and only at qualified, recent leads', async () => {
    leadFindFirst.mockResolvedValue(null);
    await resolveCarriedQualification({ customerIdentityId: 'i1', excludeListingId: 'L1' });

    const where = leadFindFirst.mock.calls[0][0].where;
    // Same-listing repetition is already deduped onto the existing lead upstream.
    expect(where.listing_id).toEqual({ not: 'L1' });
    expect(where.customer_identity_id).toBe('i1');
    expect(where.qualified_at.not).toBeNull();
    expect(where.qualified_at.gte).toBeInstanceOf(Date);
    // Most recent qualification is the best seed.
    expect(leadFindFirst.mock.calls[0][0].orderBy).toEqual({ qualified_at: 'desc' });
  });

  it('carries exactly the three customer-level facts, and NOT budget_confirmed', async () => {
    // budget_confirmed is an assertion against ONE listing's price. Carrying it
    // would let a lead reach `qualified` with nobody confirming affordability
    // against the new listing.
    const moveIn = new Date('2026-11-01');
    leadFindFirst.mockResolvedValue({
      id: 'source-lead',
      desired_move_in_date: moveIn,
      occupant_count: 3,
      qualification_notes: 'Wants parking',
    });

    const carried = await resolveCarriedQualification({ customerIdentityId: 'i1', excludeListingId: 'L2' });

    expect(carried).toEqual({
      source_lead_id: 'source-lead',
      desired_move_in_date: moveIn,
      occupant_count: 3,
      qualification_notes: 'Wants parking',
    });
    expect(carried).not.toHaveProperty('budget_confirmed');
    expect(carried).not.toHaveProperty('qualified_at');
    expect(carried).not.toHaveProperty('qualified_by_id');
  });

  it('bounds reuse to a 90-day window so stale answers are not shown as current', async () => {
    leadFindFirst.mockResolvedValue(null);
    const before = Date.now();
    await resolveCarriedQualification({ customerIdentityId: 'i1', excludeListingId: 'L1' });
    const cutoff: Date = leadFindFirst.mock.calls[0][0].where.qualified_at.gte;
    const days = (before - cutoff.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
  });

  it('fails soft — a DB error must not fail the conversion it runs inside', async () => {
    leadFindFirst.mockRejectedValue(new Error('db down'));
    expect(await resolveCarriedQualification({ customerIdentityId: 'i1', excludeListingId: 'L1' })).toBeNull();
  });
});
