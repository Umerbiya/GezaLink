/**
 * Dec-8 M5 (BUG-005): a report's status change and its audit row commit together. This COMMITS a few rows (the code under test opens its
 * own Prisma transaction, which a rolled-back harness cannot wrap) and removes them again.
 *
 * The failure is injected with a trigger that refuses the audit row of one report: `audit_logs.actor_id` has no foreign key, so a bad
 * actor id would not fail the insert. Before M5 the status stayed changed after such a failure; now it is back where it was.
 */
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@Gezalink/database';

import { applyListingReportStatus } from '../listing-report-status';
import { hasDatabase } from './module-harness';

const d = describe.skipIf(!hasDatabase);

d('applyListingReportStatus (database)', () => {
  const made = { profiles: [] as string[], listings: [] as string[], reports: [] as string[] };
  let city: string;
  let sub: string;
  let actor: string;
  let owner: string;
  let owner_client: Client;

  const report = async () => {
    const listing = await prisma.listing.create({
      data: { title: 'Reported', price: '50000', property_type: 'apartment', purpose: 'rent', sub_city_id: sub, owner_id: owner, status: 'draft', property_metadata: { create: {} } },
    });
    made.listings.push(listing.id);
    const r = await prisma.listingReport.create({ data: { listing_id: listing.id, reasons: ['wrong_price'] } });
    made.reports.push(r.id);
    return r.id;
  };
  const audits = (reportId: string) => prisma.auditLog.count({ where: { entity_type: 'listing_report', entity_id: reportId } });

  beforeAll(async () => {
    owner_client = new Client({ connectionString: process.env.DATABASE_URL });
    await owner_client.connect();
    city = (await prisma.city.create({ data: { name: `Report City ${crypto.randomUUID()}` } })).id;
    sub = (await prisma.subCity.create({ data: { city_id: city, name: 'Report Sub' } })).id;
    for (const name of ['Moderator', 'Lister']) {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: name, role: name === 'Moderator' ? 'moderator' : 'user' } });
      made.profiles.push(p.id);
      if (name === 'Moderator') actor = p.id;
      else owner = p.id;
    }
  });

  afterAll(async () => {
    await owner_client?.query('DROP TRIGGER IF EXISTS trg_m5_refuse_audit ON public.audit_logs');
    await owner_client?.query('DROP FUNCTION IF EXISTS public.m5_refuse_audit()');
    await owner_client?.end();
    await prisma.auditLog.deleteMany({ where: { entity_type: 'listing_report', entity_id: { in: made.reports } } });
    await prisma.listingReport.deleteMany({ where: { id: { in: made.reports } } });
    await prisma.listingPriceHistory.deleteMany({ where: { listing_id: { in: made.listings } } });
    await prisma.listing.deleteMany({ where: { id: { in: made.listings } } });
    await prisma.profile.deleteMany({ where: { id: { in: made.profiles } } });
    await prisma.subCity.deleteMany({ where: { id: sub } });
    await prisma.city.deleteMany({ where: { id: city } });
  });

  it('commits the status and the audit row together', async () => {
    const id = await report();
    expect(await applyListingReportStatus(prisma, { reportId: id, status: 'action_taken', note: ' removed ', actorId: actor })).toBe(true);
    const row = await prisma.listingReport.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('action_taken');
    expect(row.review_note).toBe('removed');
    expect(row.reviewed_by_id).toBe(actor);
    expect(row.reviewed_at).not.toBeNull();
    expect(await audits(id)).toBe(1);
  });

  it('a failing audit insert leaves the report exactly as it was', async () => {
    const id = await report();
    await owner_client.query(`
      CREATE OR REPLACE FUNCTION public.m5_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.entity_type = 'listing_report' AND NEW.entity_id = '${id}'::uuid THEN RAISE EXCEPTION 'm5_audit_refused'; END IF;
        RETURN NEW;
      END $$`);
    await owner_client.query('DROP TRIGGER IF EXISTS trg_m5_refuse_audit ON public.audit_logs');
    await owner_client.query('CREATE TRIGGER trg_m5_refuse_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.m5_refuse_audit()');

    await expect(applyListingReportStatus(prisma, { reportId: id, status: 'dismissed', note: 'nothing wrong', actorId: actor })).rejects.toThrow();

    const row = await prisma.listingReport.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.review_note).toBeNull();
    expect(row.reviewed_by_id).toBeNull();
    expect(row.reviewed_at).toBeNull();
    expect(await audits(id)).toBe(0);
  });

  it('reopening to pending clears the reviewer', async () => {
    const id = await report();
    await owner_client.query('DROP TRIGGER IF EXISTS trg_m5_refuse_audit ON public.audit_logs');
    await applyListingReportStatus(prisma, { reportId: id, status: 'reviewed', actorId: actor });
    await applyListingReportStatus(prisma, { reportId: id, status: 'pending', actorId: actor });
    const row = await prisma.listingReport.findUniqueOrThrow({ where: { id } });
    expect([row.status, row.reviewed_by_id, row.reviewed_at]).toEqual(['pending', null, null]);
    expect(await audits(id)).toBe(2);
  });

  it('an unknown report is false and writes nothing', async () => {
    const id = crypto.randomUUID();
    expect(await applyListingReportStatus(prisma, { reportId: id, status: 'dismissed', actorId: actor })).toBe(false);
    expect(await audits(id)).toBe(0);
  });
});
