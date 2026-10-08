/**
 * Phase 12 §15.2 — the "run both paths against the same input and diff" step
 * for the first three ported RPCs, made repeatable rather than a one-time
 * manual comparison.
 *
 * `rpc-ported.ts` reimplements `list_cities`, `get_boost_options` and
 * `get_public_offer_counts` in Prisma. This test seeds fixtures, then calls
 * both the SQL function (via `callRpcAs`, the existing path) and the Prisma
 * port (via `callPortedRpc`, bypassing `isRpcPorted`'s flag entirely so this
 * runs the same regardless of `RPC_PRISMA_PORTS`) and asserts the two outputs
 * are the same value — not merely the same shape. This is what the migration
 * plan means by "diff" for a domain that has no live production traffic to
 * shadow yet: cutover (Phase 11) hasn't happened, so there is nothing to
 * sample. Passing this is the pre-condition for flipping the flag in any
 * environment that does have real traffic to validate against afterward.
 *
 * Needs a database; skips itself without `DATABASE_URL` like the rest of this
 * suite (see claim-isolation.test.ts's header).
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb('RPC → Prisma port parity (needs DATABASE_URL)', () => {
  const cityId = randomUUID();
  const subCityId = randomUUID();
  const ownerId = randomUUID();
  const tenantId = randomUUID();
  const tenant2Id = randomUUID();
  const customerId = randomUUID();
  const customer2Id = randomUUID();
  const requirementId = randomUUID();
  const requirement2Id = randomUUID();
  const listingAId = randomUUID();
  const listingBId = randomUUID();
  const packageId = randomUUID();
  const bankId = randomUUID();

  beforeAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);

      await tx.city.create({
        data: { id: cityId, name: `rpc-port-fixture-city-${cityId}`, is_active: true },
      });
      await tx.subCity.create({
        data: { id: subCityId, name: `rpc-port-fixture-subcity-${subCityId}`, city_id: cityId, is_active: true },
      });
      await tx.profile.createMany({
        data: [
          { id: ownerId, full_name: 'RPC Port Fixture Owner', role: 'tenant', is_owner: true },
          { id: tenantId, full_name: 'RPC Port Fixture Tenant', role: 'tenant' },
          { id: tenant2Id, full_name: 'RPC Port Fixture Tenant 2', role: 'tenant' },
        ],
      });
      await tx.listing.createMany({
        data: [
          {
            id: listingAId,
            title: 'RPC port fixture listing A',
            price: 1000000,
            property_type: 'apartment',
            purpose: 'rent',
            sub_city_id: subCityId,
            listing_source: 'owner_self_listed',
            owner_id: ownerId,
          },
          {
            id: listingBId,
            title: 'RPC port fixture listing B',
            price: 2000000,
            property_type: 'house',
            purpose: 'sale',
            sub_city_id: subCityId,
            listing_source: 'owner_self_listed',
            owner_id: ownerId,
          },
        ],
      });
      // Offers belong to a customer and a requirement.
      await tx.customer.createMany({
        data: [
          { id: customerId, full_name: 'RPC port customer 1', profile_id: tenantId },
          { id: customer2Id, full_name: 'RPC port customer 2', profile_id: tenant2Id },
        ],
      });
      await tx.propertyRequirement.createMany({
        data: [
          { id: requirementId, customer_id: customerId, city_id: cityId },
          { id: requirement2Id, customer_id: customer2Id, city_id: cityId },
        ],
      });
      // Two live offers on A (counted), one terminal offer on B (not counted —
      // `accepted` is outside the `submitted`/`countered` filter both the SQL
      // function and the Prisma port apply), proving the port doesn't just count rows.
      await tx.offer.createMany({
        data: [
          {
            listing_id: listingAId, customer_id: customerId, requirement_id: requirementId, occupant_count: 1,
            move_in_date: new Date('2026-11-01'), initial_amount: 900000, current_amount: 900000,
            status: 'submitted',
          },
          {
            listing_id: listingAId, customer_id: customer2Id, requirement_id: requirement2Id, occupant_count: 2,
            move_in_date: new Date('2026-11-15'), initial_amount: 950000, current_amount: 950000,
            status: 'countered',
          },
          {
            listing_id: listingBId, customer_id: customerId, requirement_id: requirementId, occupant_count: 1,
            move_in_date: new Date('2026-12-01'), initial_amount: 1900000, current_amount: 1900000,
            status: 'accepted',
          },
        ],
      });

      await tx.boostPackage.create({
        data: { id: packageId, label: 'RPC port fixture package', duration_days: 7, price_etb: 500, is_active: true, sort_order: 999 },
      });
      await tx.boostBankAccount.create({
        data: { id: bankId, bank_name: 'RPC Port Fixture Bank', account_name: 'Fixture', account_number: '00000000', is_active: true, sort_order: 999 },
      });
    });
  });

  afterAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.offer.deleteMany({ where: { listing_id: { in: [listingAId, listingBId] } } });
      await tx.listing.deleteMany({ where: { id: { in: [listingAId, listingBId] } } });
      await tx.propertyRequirement.deleteMany({ where: { id: { in: [requirementId, requirement2Id] } } });
      await tx.customer.deleteMany({ where: { id: { in: [customerId, customer2Id] } } });
      await tx.profile.deleteMany({ where: { id: { in: [ownerId, tenantId, tenant2Id] } } });
      await tx.subCity.deleteMany({ where: { id: subCityId } });
      await tx.city.deleteMany({ where: { id: cityId } });
      await tx.boostPackage.deleteMany({ where: { id: packageId } });
      await tx.boostBankAccount.deleteMany({ where: { id: bankId } });
    });
  });

  it('list_cities: the Prisma port returns exactly what the SQL function returns', async () => {
    const { callRpcAs } = await import('@Gezalink/api/rpc-core');
    const { callPortedRpc } = await import('@Gezalink/api/rpc-ported');

    const sqlResult = await callRpcAs<Array<{ id: string; name: string }>>(null, 'list_cities', []);
    const prismaResult = await callPortedRpc('list_cities', {});

    expect(sqlResult.error).toBeNull();
    expect(prismaResult.error).toBeNull();

    const sqlRow = (sqlResult.data ?? []).find((c) => c.id === cityId);
    const prismaRow = (prismaResult.data as Array<{ id: string; name: string }>).find((c) => c.id === cityId);
    expect(prismaRow).toEqual(sqlRow);

    // Same ordering too, not just the same set.
    const sqlOrder = (sqlResult.data ?? []).map((c) => c.id);
    const prismaOrder = (prismaResult.data as Array<{ id: string }>).map((c) => c.id);
    expect(prismaOrder).toEqual(sqlOrder);
  });

  it('get_boost_options: packages and banks match byte-for-byte, including price_etb as text', async () => {
    const { callRpcAs } = await import('@Gezalink/api/rpc-core');
    const { callPortedRpc } = await import('@Gezalink/api/rpc-ported');

    type BoostOptions = {
      packages: Array<{ id: string; label: string; duration_days: number; price_etb: string }>;
      banks: Array<{ id: string; bank_name: string; account_name: string; account_number: string }>;
    };

    const sqlResult = await callRpcAs<BoostOptions>(null, 'get_boost_options', []);
    const prismaResult = await callPortedRpc('get_boost_options', {});

    expect(sqlResult.error).toBeNull();
    expect(prismaResult.error).toBeNull();

    expect(prismaResult.data).toEqual(sqlResult.data);
  });

  it('get_public_offer_counts: aggregates match, and a listing with no matching offer is simply absent', async () => {
    const { callRpcAs } = await import('@Gezalink/api/rpc-core');
    const { callPortedRpc } = await import('@Gezalink/api/rpc-ported');

    const ids = [listingAId, listingBId];

    const sqlResult = await callRpcAs<Array<{ listing_id: string; offer_count: number }>>(
      null,
      'get_public_offer_counts',
      [{ value: ids, cast: 'uuid[]' }],
      { returnsSet: true },
    );
    const prismaResult = await callPortedRpc('get_public_offer_counts', { p_listing_ids: ids });

    expect(sqlResult.error).toBeNull();
    expect(prismaResult.error).toBeNull();

    const sortByListing = (rows: Array<{ listing_id: string; offer_count: number }>) =>
      [...rows].sort((a, b) => a.listing_id.localeCompare(b.listing_id));

    expect(sortByListing(prismaResult.data as Array<{ listing_id: string; offer_count: number }>)).toEqual(
      sortByListing(sqlResult.data ?? []),
    );

    // Listing A has 2 countable offers (the accepted one on B doesn't count);
    // listing B has zero countable offers and must be ABSENT, not a zero row.
    const forA = (prismaResult.data as Array<{ listing_id: string; offer_count: number }>).find(
      (r) => r.listing_id === listingAId,
    );
    expect(forA?.offer_count).toBe(2);
    expect(
      (prismaResult.data as Array<{ listing_id: string; offer_count: number }>).some((r) => r.listing_id === listingBId),
    ).toBe(false);
  });
});
