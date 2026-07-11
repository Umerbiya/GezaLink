-- P0 — Denormalize city_id + sub_city_id onto Lead / ShowingRequest /
-- ListingTransaction / PayoutRequest (pr.web-portal §6). Applied to Supabase
-- project PropertyLink (axsprpztosatvolqnyvm) via MCP apply_migration
-- (name: p0_denorm_city_subcity). Mirrored (columns + indexes) in schema.prisma.
--
-- Columns are kept NULLABLE and populated by BEFORE-INSERT/UPDATE triggers (the
-- source of truth is the listing's sub_city). This keeps every existing insert
-- path working without code changes and stays compatible with Prisma's optional
-- create input; the triggers guarantee the columns are always populated in
-- practice, so scoping filters can rely on them.

-- 1) Nullable columns ---------------------------------------------------------
ALTER TABLE public.leads                 ADD COLUMN IF NOT EXISTS city_id uuid, ADD COLUMN IF NOT EXISTS sub_city_id uuid;
ALTER TABLE public.showing_requests      ADD COLUMN IF NOT EXISTS city_id uuid, ADD COLUMN IF NOT EXISTS sub_city_id uuid;
ALTER TABLE public.listing_transactions  ADD COLUMN IF NOT EXISTS city_id uuid, ADD COLUMN IF NOT EXISTS sub_city_id uuid;
ALTER TABLE public.payout_requests       ADD COLUMN IF NOT EXISTS city_id uuid, ADD COLUMN IF NOT EXISTS sub_city_id uuid;

-- 2) Backfill -----------------------------------------------------------------
UPDATE public.leads le SET sub_city_id = l.sub_city_id, city_id = sc.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = le.listing_id;
UPDATE public.showing_requests s SET sub_city_id = l.sub_city_id, city_id = sc.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = s.listing_id;
UPDATE public.listing_transactions t SET sub_city_id = l.sub_city_id, city_id = sc.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = t.listing_id;
UPDATE public.payout_requests p SET sub_city_id = t.sub_city_id, city_id = t.city_id
  FROM public.listing_transactions t WHERE t.id = p.transaction_id;

-- 3) Trigger functions --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_set_geo_from_listing() RETURNS trigger AS $$
BEGIN
  SELECT l.sub_city_id, sc.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = NEW.listing_id;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.fn_set_geo_from_transaction() RETURNS trigger AS $$
BEGIN
  SELECT t.sub_city_id, t.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listing_transactions t WHERE t.id = NEW.transaction_id;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

-- 4) Triggers -----------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_leads_geo ON public.leads;
CREATE TRIGGER trg_leads_geo BEFORE INSERT OR UPDATE OF listing_id ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();
DROP TRIGGER IF EXISTS trg_showings_geo ON public.showing_requests;
CREATE TRIGGER trg_showings_geo BEFORE INSERT OR UPDATE OF listing_id ON public.showing_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();
DROP TRIGGER IF EXISTS trg_txn_geo ON public.listing_transactions;
CREATE TRIGGER trg_txn_geo BEFORE INSERT OR UPDATE OF listing_id ON public.listing_transactions
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();
DROP TRIGGER IF EXISTS trg_payout_geo ON public.payout_requests;
CREATE TRIGGER trg_payout_geo BEFORE INSERT OR UPDATE OF transaction_id ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_transaction();

-- 5) FK constraints -----------------------------------------------------------
ALTER TABLE public.leads                ADD CONSTRAINT fk_leads_city     FOREIGN KEY (city_id)     REFERENCES public.cities(id)     ON DELETE CASCADE;
ALTER TABLE public.leads                ADD CONSTRAINT fk_leads_subcity  FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id)  ON DELETE CASCADE;
ALTER TABLE public.showing_requests     ADD CONSTRAINT fk_sr_city        FOREIGN KEY (city_id)     REFERENCES public.cities(id)     ON DELETE CASCADE;
ALTER TABLE public.showing_requests     ADD CONSTRAINT fk_sr_subcity     FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id)  ON DELETE CASCADE;
ALTER TABLE public.listing_transactions ADD CONSTRAINT fk_lt_city        FOREIGN KEY (city_id)     REFERENCES public.cities(id)     ON DELETE CASCADE;
ALTER TABLE public.listing_transactions ADD CONSTRAINT fk_lt_subcity     FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id)  ON DELETE CASCADE;
ALTER TABLE public.payout_requests      ADD CONSTRAINT fk_pr_city        FOREIGN KEY (city_id)     REFERENCES public.cities(id)     ON DELETE CASCADE;
ALTER TABLE public.payout_requests      ADD CONSTRAINT fk_pr_subcity     FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id)  ON DELETE CASCADE;

-- 6) Indexes ------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_leads_city    ON public.leads(city_id);
CREATE INDEX IF NOT EXISTS idx_leads_subcity ON public.leads(sub_city_id);
CREATE INDEX IF NOT EXISTS idx_sr_city       ON public.showing_requests(city_id);
CREATE INDEX IF NOT EXISTS idx_sr_subcity    ON public.showing_requests(sub_city_id);
CREATE INDEX IF NOT EXISTS idx_lt_city       ON public.listing_transactions(city_id);
CREATE INDEX IF NOT EXISTS idx_lt_subcity    ON public.listing_transactions(sub_city_id);
CREATE INDEX IF NOT EXISTS idx_pr_city       ON public.payout_requests(city_id);
CREATE INDEX IF NOT EXISTS idx_pr_subcity    ON public.payout_requests(sub_city_id);
