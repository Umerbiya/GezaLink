-- Oct-19 plan P3.4: a lease belongs to a deal and a customer, and may be closed by any staff member.
--
-- Before: lease_contracts.closing_subcity_admin_id referenced subcity_admin_profiles, so a close by
-- a City Admin, Super Admin or broker could not record itself there (E3), and renewal reminders
-- found the tenant by walking listing -> latest deal -> showings[0] -> customer (G2), which
-- usually resolved to nothing.
--
-- After: transaction_id (UNIQUE, the deal that created the lease), customer_id (the tenant, from
-- deal -> offer -> customer) and closed_by_id (any profile). The old column is dropped: nothing
-- outside close_broker_deal_v2, leases.ts and the renewal cron read it.

ALTER TABLE "public"."lease_contracts"
  ADD COLUMN "transaction_id" uuid,
  ADD COLUMN "customer_id"    uuid,
  ADD COLUMN "closed_by_id"   uuid;

-- Backfill closed_by_id: the SubCity Admin who closed is a profile id already.
UPDATE "public"."lease_contracts" SET "closed_by_id" = "closing_subcity_admin_id"
 WHERE "closing_subcity_admin_id" IS NOT NULL;

-- Backfill transaction_id: the listing's latest deal closed on or before the lease was created.
-- A deal may hold only one lease, so a deal already claimed is skipped.
WITH cand AS (
  SELECT DISTINCT ON (lc.id) lc.id AS lease_id, t.id AS txn_id
    FROM public.lease_contracts lc
    JOIN public.listing_transactions t
      ON t.listing_id = lc.listing_id AND t.closed_at <= lc.created_at + interval '1 day'
   ORDER BY lc.id, t.closed_at DESC
), uniq AS (
  SELECT DISTINCT ON (txn_id) lease_id, txn_id FROM cand ORDER BY txn_id, lease_id
)
UPDATE public.lease_contracts lc SET transaction_id = u.txn_id FROM uniq u WHERE lc.id = u.lease_id;

UPDATE public.lease_contracts lc SET customer_id = o.customer_id
  FROM public.listing_transactions t JOIN public.offers o ON o.id = t.offer_id
 WHERE lc.transaction_id = t.id;

ALTER TABLE "public"."lease_contracts" DROP CONSTRAINT "fk_lease_closing_subcity_admin";
ALTER TABLE "public"."lease_contracts" DROP COLUMN "closing_subcity_admin_id";

ALTER TABLE "public"."lease_contracts"
  ADD CONSTRAINT "fk_lease_transaction" FOREIGN KEY ("transaction_id")
      REFERENCES "public"."listing_transactions"("id") ON UPDATE CASCADE ON DELETE SET NULL,
  ADD CONSTRAINT "fk_lease_customer" FOREIGN KEY ("customer_id")
      REFERENCES "public"."customers"("id") ON UPDATE CASCADE ON DELETE SET NULL,
  ADD CONSTRAINT "fk_lease_closed_by" FOREIGN KEY ("closed_by_id")
      REFERENCES "public"."profiles"("id") ON UPDATE CASCADE ON DELETE SET NULL;
CREATE UNIQUE INDEX "lease_contracts_transaction_id_key" ON "public"."lease_contracts"("transaction_id");
CREATE INDEX "lease_contracts_customer_id_idx" ON "public"."lease_contracts"("customer_id");

-- close_broker_deal_v2: the lease insert now records the deal, the customer and any closer.
DO $$
DECLARE
  v_def text;
BEGIN
  v_def := pg_get_functiondef('public.close_broker_deal_v2(uuid,jsonb)'::regprocedure);
  v_def := replace(v_def,
$a$      listing_id, closing_subcity_admin_id, lease_start, lease_end, renewal_due_at)
    VALUES (
      v_listing.id,
      (SELECT sa.id FROM public.subcity_admin_profiles sa WHERE sa.id = b),
      v_lease_start, v_lease_end, v_lease_end - interval '60 days');$a$,
$b$      listing_id, transaction_id, customer_id, closed_by_id, lease_start, lease_end, renewal_due_at)
    VALUES (
      v_listing.id, v_txn, v_offer.customer_id, b,
      v_lease_start, v_lease_end, v_lease_end - interval '60 days');$b$);
  IF position('closed_by_id' IN v_def) = 0 THEN
    RAISE EXCEPTION 'lease insert in close_broker_deal_v2 not found; migration needs updating';
  END IF;
  EXECUTE v_def;
END
$$;
