-- v2 S4.1: the catalog, the plans and the company bank accounts (spec monetization §1 and §5).
--
-- Everything that can be sold is a `catalog_products` row (one row per sellable variant) with versioned `catalog_prices`
-- rows. A price is NEVER updated in place: a new price is a new row with a later `effective_from`, and an order line (S4.2)
-- keeps the `price_id` it was bought at, so changing a price cannot rewrite history. The same idea as the append-only
-- `system_configuration`.
--
-- The tables are written by the TypeScript module `modules/billing` as the `authenticated` role (the S3.1 pattern):
--   RLS decides WHICH ROWS    the public sees active products, their prices in force and active plans; Admin and Finance see
--                             everything; only Admin writes (Finance reads, route table of roles-and-permissions §4).
--   Column grants decide WHAT  only the columns an editor owns. Kind, dimensions, codes and the badge of a plan are fixed by
--                             the migration; an edit of them is a new migration.
--   Triggers keep the INVARIANTS  prices are append only and ordered, a product cannot go on sale without a price, every
--                             change leaves an `audit_logs` row.
-- Authorization stays in TypeScript (`assertCan(actor, 'catalog.manage' | 'plan.manage' | 'bank_account.manage')`); the SQL
-- repeats only that the caller is an active admin.
--
-- Prices are ETB, Decimal(15,2) and VAT-INCLUSIVE (spec §1). `system_configuration.vat_rate` is the rate the quote extracts
-- from the gross; the invoice (S4.6) stores the rate it was issued at (decision Q2).
--
-- The seed is the whole price sheet with NO prices and every product inactive (decision Q1: the actual prices are not
-- decided). A product cannot be activated until it has a price in force, so a TBD cell cannot be sold by accident.

-- 1. Types ---------------------------------------------------------------------------------------------------------------------
CREATE TYPE public."CatalogProductKind" AS ENUM ('posting_fee', 'boost_premium', 'boost_featured', 'boost_refresh', 'subscription');
CREATE TYPE public."BillingPeriod" AS ENUM ('monthly', 'yearly');
CREATE TYPE public."BankAccountKind" AS ENUM ('bank', 'wallet');

-- 2. Helpers -------------------------------------------------------------------------------------------------------------------
-- Is the caller one of `p_roles`? A write needs an active account; a read also admits a suspended one (a suspended staff
-- member keeps reads and loses writes, permissions.ts rule 1).
CREATE OR REPLACE FUNCTION public._actor_role_in(p_roles text[], p_write boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = auth.uid() AND p.deleted_at IS NULL
       AND p.role::text = ANY (p_roles)
       AND (p.status::text = 'active' OR (NOT p_write AND p.status::text = 'suspended'))
  )
$function$;
REVOKE ALL ON FUNCTION public._actor_role_in(text[], boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._actor_role_in(text[], boolean) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._billing_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$function$;

-- 3. plans (spec §5) -----------------------------------------------------------------------------------------------------------
-- NULL in a quota column means TBD (decision Q1). A plan cannot be active while any of them is TBD.
CREATE TABLE public.plans (
  id                        uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  code                      text         NOT NULL,
  name_en                   text         NOT NULL,
  name_am                   text         NOT NULL,
  listing_quota             integer,
  monthly_boost_credits     jsonb,
  max_listing_duration_days integer,
  analytics                 boolean      NOT NULL DEFAULT false,
  priority_support          boolean      NOT NULL DEFAULT false,
  badge                     text,
  allowed_account_types     "AccountType"[] NOT NULL DEFAULT ARRAY['individual', 'agency']::"AccountType"[],
  is_active                 boolean      NOT NULL DEFAULT false,
  sort_order                integer      NOT NULL DEFAULT 0,
  created_at                timestamptz  NOT NULL DEFAULT now(),
  updated_at                timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT plans_code_key UNIQUE (code),
  CONSTRAINT plans_code_known CHECK (code IN ('basic', 'pro', 'agency')),
  CONSTRAINT plans_badge_known CHECK (badge IS NULL OR badge IN ('pro_member', 'agency_member')),
  CONSTRAINT plans_names_present CHECK (btrim(name_en) <> '' AND btrim(name_am) <> '' AND char_length(name_en) <= 60 AND char_length(name_am) <= 60),
  CONSTRAINT plans_listing_quota_range CHECK (listing_quota IS NULL OR listing_quota BETWEEN 0 AND 100000),
  CONSTRAINT plans_duration_range CHECK (max_listing_duration_days IS NULL OR max_listing_duration_days BETWEEN 1 AND 366),
  CONSTRAINT plans_credits_shape CHECK (
    monthly_boost_credits IS NULL OR (
      jsonb_typeof(monthly_boost_credits) = 'object'
      AND monthly_boost_credits ?& ARRAY['premium', 'featured', 'refresh']
      AND (monthly_boost_credits - 'premium' - 'featured' - 'refresh') = '{}'::jsonb
      AND jsonb_typeof(monthly_boost_credits -> 'premium') = 'number' AND (monthly_boost_credits ->> 'premium') ~ '^[0-9]{1,4}$'
      AND jsonb_typeof(monthly_boost_credits -> 'featured') = 'number' AND (monthly_boost_credits ->> 'featured') ~ '^[0-9]{1,4}$'
      AND jsonb_typeof(monthly_boost_credits -> 'refresh') = 'number' AND (monthly_boost_credits ->> 'refresh') ~ '^[0-9]{1,4}$')),
  CONSTRAINT plans_accounts_nonempty CHECK (cardinality(allowed_account_types) >= 1),
  -- a plan with a TBD quota (decision Q1) is not for sale
  CONSTRAINT plans_active_needs_terms CHECK (
    NOT is_active OR (listing_quota IS NOT NULL AND monthly_boost_credits IS NOT NULL AND max_listing_duration_days IS NOT NULL))
);
COMMENT ON TABLE public.plans IS 'Subscription plans (spec monetization §5). Three rows, seeded; the quota columns are NULL (TBD, decision Q1) until Admin sets them.';
COMMENT ON COLUMN public.plans.badge IS 'The status badge a paying member shows (D17). Fixed by the migration: a badge is never an admin input and is hidden when the plan lapses.';

INSERT INTO public.plans (code, name_en, name_am, badge, allowed_account_types, sort_order) VALUES
  ('basic',  'Basic',  'መሠረታዊ', NULL,            ARRAY['individual', 'agency']::"AccountType"[], 10),
  ('pro',    'Pro',    'ፕሮ',     'pro_member',    ARRAY['individual', 'agency']::"AccountType"[], 20),
  ('agency', 'Agency', 'ኤጀንሲ',   'agency_member', ARRAY['agency']::"AccountType"[],               30);

-- 4. catalog_products (spec §1) ------------------------------------------------------------------------------------------------
-- One row per sellable variant. The dimension columns that apply to a kind are required and the others must be empty, so a
-- row cannot be half of one thing and half of another.
CREATE TABLE public.catalog_products (
  id             uuid                  PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text                  NOT NULL,
  kind           "CatalogProductKind"  NOT NULL,
  purpose        "ListingPurpose",
  category       "ListingCategory",
  duration_days  integer,
  pack_size      integer,
  plan_id        uuid                  REFERENCES public.plans (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  billing_period "BillingPeriod",
  name_en        text                  NOT NULL,
  name_am        text                  NOT NULL,
  is_active      boolean               NOT NULL DEFAULT false,
  sort_order     integer               NOT NULL DEFAULT 0,
  created_at     timestamptz           NOT NULL DEFAULT now(),
  updated_at     timestamptz           NOT NULL DEFAULT now(),
  CONSTRAINT catalog_products_code_key UNIQUE (code),
  CONSTRAINT catalog_products_code_format CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT catalog_products_names_present CHECK (btrim(name_en) <> '' AND btrim(name_am) <> ''),
  CONSTRAINT catalog_products_dimensions CHECK (
    CASE kind
      WHEN 'posting_fee'    THEN purpose IS NOT NULL AND category IS NOT NULL AND duration_days BETWEEN 1 AND 366
                                 AND pack_size IS NULL AND plan_id IS NULL AND billing_period IS NULL
      WHEN 'boost_premium'  THEN duration_days BETWEEN 1 AND 366
                                 AND purpose IS NULL AND category IS NULL AND pack_size IS NULL AND plan_id IS NULL AND billing_period IS NULL
      WHEN 'boost_featured' THEN duration_days BETWEEN 1 AND 366
                                 AND purpose IS NULL AND category IS NULL AND pack_size IS NULL AND plan_id IS NULL AND billing_period IS NULL
      WHEN 'boost_refresh'  THEN pack_size BETWEEN 1 AND 1000
                                 AND purpose IS NULL AND category IS NULL AND duration_days IS NULL AND plan_id IS NULL AND billing_period IS NULL
      WHEN 'subscription'   THEN plan_id IS NOT NULL AND billing_period IS NOT NULL
                                 AND purpose IS NULL AND category IS NULL AND duration_days IS NULL AND pack_size IS NULL
    END)
);
COMMENT ON TABLE public.catalog_products IS 'Everything that can be sold, one row per variant (spec monetization §1). Seeded by the migration; Admin sets the price and switches a product on, nothing else.';
-- One product per variant, whatever its code: a NULL dimension counts as a value.
CREATE UNIQUE INDEX uq_catalog_products_variant
  ON public.catalog_products (kind, purpose, category, duration_days, pack_size, plan_id, billing_period) NULLS NOT DISTINCT;
CREATE INDEX catalog_products_kind_sort_order_idx ON public.catalog_products (kind, sort_order);

-- the seed: the whole sheet, every product inactive and unpriced (decision Q1)
INSERT INTO public.catalog_products (code, kind, purpose, category, duration_days, name_en, name_am, sort_order)
SELECT 'posting_fee_' || d.purpose || '_' || d.category || '_' || t.days || 'd',
       'posting_fee', d.purpose::"ListingPurpose", d.category::"ListingCategory", t.days,
       'Posting fee · ' || initcap(d.purpose) || ' · ' || initcap(d.category) || ' · ' || t.days || ' days',
       'የዝርዝር ክፍያ · ' || CASE d.purpose WHEN 'rent' THEN 'ኪራይ' ELSE 'ሽያጭ' END
         || ' · ' || CASE d.category WHEN 'residential' THEN 'መኖሪያ' WHEN 'commercial' THEN 'ንግድ' ELSE 'መሬት' END
         || ' · ' || t.days || ' ቀናት',
       d.ord * 10 + t.days / 30
  FROM (VALUES ('rent', 'residential', 1), ('rent', 'commercial', 2), ('sale', 'residential', 3),
               ('sale', 'commercial', 4), ('sale', 'land', 5)) AS d (purpose, category, ord)
 CROSS JOIN (VALUES (30), (60), (90)) AS t (days);

INSERT INTO public.catalog_products (code, kind, duration_days, name_en, name_am, sort_order)
SELECT 'boost_' || k.kind || '_' || t.days || 'd', ('boost_' || k.kind)::"CatalogProductKind", t.days,
       k.label_en || ' boost · ' || t.days || ' days', k.label_am || ' ማስተዋወቂያ · ' || t.days || ' ቀናት',
       k.ord * 100 + t.days
  FROM (VALUES ('premium', 'Premium', 'ፕሪሚየም', 1), ('featured', 'Featured', 'ተመራጭ', 2)) AS k (kind, label_en, label_am, ord)
 CROSS JOIN (VALUES (7), (14), (30)) AS t (days);

INSERT INTO public.catalog_products (code, kind, pack_size, name_en, name_am, sort_order)
SELECT 'boost_refresh_pack_' || n, 'boost_refresh', n,
       CASE n WHEN 1 THEN 'Refresh · 1 refresh' ELSE 'Refresh pack · ' || n || ' refreshes' END,
       CASE n WHEN 1 THEN 'ማደስ · 1 ጊዜ' ELSE 'የማደስ ጥቅል · ' || n || ' ጊዜ' END,
       300 + n
  FROM (VALUES (1), (5), (10)) AS p (n);

INSERT INTO public.catalog_products (code, kind, plan_id, billing_period, name_en, name_am, sort_order)
SELECT 'subscription_' || pl.code || '_' || b.period, 'subscription', pl.id, b.period::"BillingPeriod",
       pl.name_en || ' plan · ' || b.period, pl.name_am || ' እቅድ · ' || CASE b.period WHEN 'monthly' THEN 'ወርሃዊ' ELSE 'ዓመታዊ' END,
       400 + pl.sort_order + b.ord
  FROM public.plans pl CROSS JOIN (VALUES ('monthly', 1), ('yearly', 2)) AS b (period, ord);

-- 5. catalog_prices: append only ---------------------------------------------------------------------------------------------------
CREATE TABLE public.catalog_prices (
  id             uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id     uuid           NOT NULL REFERENCES public.catalog_products (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  amount         numeric(15, 2) NOT NULL,
  currency       text           NOT NULL DEFAULT 'ETB',
  effective_from timestamptz    NOT NULL DEFAULT now(),
  /** Soft reference to profiles.id (no FK: a price row is financial history and must never be touched by a profile delete). */
  created_by     uuid,
  created_at     timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT catalog_prices_amount_range CHECK (amount >= 0),
  CONSTRAINT catalog_prices_currency CHECK (currency = 'ETB'),
  CONSTRAINT catalog_prices_product_id_effective_from_key UNIQUE (product_id, effective_from)
);
COMMENT ON TABLE public.catalog_prices IS 'Versioned prices (ETB, VAT-inclusive). A version is in force from its effective_from until the next one. Rows are never updated or deleted (trigger), so an order line that keeps a price_id keeps its price for ever.';
CREATE INDEX catalog_prices_product_id_effective_from_idx ON public.catalog_prices (product_id, effective_from DESC);

-- A new version must come after every existing one, so a price in force at an earlier moment can never change afterwards
-- (a back-dated insert would rewrite what a quote "at" that moment returns).
CREATE OR REPLACE FUNCTION public._catalog_price_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- two admins saving the same product at the same time: the second waits, then sees the first
  PERFORM pg_advisory_xact_lock(hashtextextended('catalog_price:' || NEW.product_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.catalog_prices p WHERE p.product_id = NEW.product_id AND p.effective_from >= NEW.effective_from) THEN
    RAISE EXCEPTION 'price_version_out_of_order' USING ERRCODE = 'P0001';
  END IF;
  NEW.created_by := coalesce(auth.uid(), NEW.created_by);
  RETURN NEW;
END
$function$;
CREATE TRIGGER trg_catalog_prices_insert BEFORE INSERT ON public.catalog_prices
  FOR EACH ROW EXECUTE FUNCTION public._catalog_price_insert();

CREATE OR REPLACE FUNCTION public._catalog_price_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'price_immutable' USING ERRCODE = 'P0001',
    HINT = 'A price is never changed: insert a new version with a later effective_from.';
END
$function$;
CREATE TRIGGER trg_catalog_prices_immutable BEFORE UPDATE OR DELETE ON public.catalog_prices
  FOR EACH ROW EXECUTE FUNCTION public._catalog_price_immutable();
CREATE TRIGGER trg_catalog_prices_no_truncate BEFORE TRUNCATE ON public.catalog_prices
  FOR EACH STATEMENT EXECUTE FUNCTION public._catalog_price_immutable();

-- A product goes on sale only with a price in force (decision Q1: a TBD cell is not sellable).
CREATE OR REPLACE FUNCTION public._catalog_product_activate_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_active AND NOT OLD.is_active
     AND NOT EXISTS (SELECT 1 FROM public.catalog_prices p WHERE p.product_id = NEW.id AND p.effective_from <= now()) THEN
    RAISE EXCEPTION 'price_not_set' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER trg_catalog_products_activate BEFORE UPDATE OF is_active ON public.catalog_products
  FOR EACH ROW EXECUTE FUNCTION public._catalog_product_activate_guard();
CREATE TRIGGER trg_catalog_products_stamp BEFORE UPDATE ON public.catalog_products
  FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();
CREATE TRIGGER trg_plans_stamp BEFORE UPDATE ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();

-- 6. company_bank_accounts -------------------------------------------------------------------------------------------------------
-- Where a buyer sends the transfer (manual bank payments, D6). Replaces `boost_bank_accounts` and `company_payment_accounts`;
-- the v2 marketplace has no geographic scope, so the v1 city column is gone. A row is deactivated, never deleted.
CREATE TABLE public.company_bank_accounts (
  id             uuid               PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_name      text               NOT NULL,
  account_name   text               NOT NULL,
  account_number text               NOT NULL,
  kind           "BankAccountKind"  NOT NULL DEFAULT 'bank',
  is_active      boolean            NOT NULL DEFAULT true,
  sort_order     integer            NOT NULL DEFAULT 0,
  created_at     timestamptz        NOT NULL DEFAULT now(),
  updated_at     timestamptz        NOT NULL DEFAULT now(),
  CONSTRAINT company_bank_accounts_bank_name CHECK (btrim(bank_name) <> '' AND char_length(bank_name) <= 80),
  CONSTRAINT company_bank_accounts_account_name CHECK (btrim(account_name) <> '' AND char_length(account_name) <= 120),
  CONSTRAINT company_bank_accounts_account_number CHECK (btrim(account_number) <> '' AND char_length(account_number) <= 40),
  CONSTRAINT company_bank_accounts_sort CHECK (sort_order BETWEEN 0 AND 10000)
);
COMMENT ON TABLE public.company_bank_accounts IS 'Company accounts and wallets a buyer pays into (spec monetization §2), shown at checkout by sort_order. Replaces boost_bank_accounts and company_payment_accounts.';
-- one row per account number, ignoring spaces, dashes and case ("1000 1234" and "10001234" are the same account)
CREATE UNIQUE INDEX uq_company_bank_accounts_number
  ON public.company_bank_accounts ((regexp_replace(lower(account_number), '[^a-z0-9]', '', 'g')));
CREATE INDEX company_bank_accounts_is_active_sort_order_idx ON public.company_bank_accounts (is_active, sort_order);
CREATE TRIGGER trg_company_bank_accounts_stamp BEFORE UPDATE ON public.company_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();

-- 6b. the data move --------------------------------------------------------------------------------------------------------------
-- S2.3 left the accounts to move in `archive_v1.v2_handoff_bank_accounts`: `boost_bank_accounts` U `company_payment_accounts`,
-- already de-duplicated by account number, counted, with the tables it came from (decision B2 of the data move). This reads that
-- table, so there is one definition of "the same account". It carries no `kind`, so a wallet is told from a bank by the archived
-- `company_payment_accounts` row of the same number (everything else is a bank).
--
-- A database built from the baseline (CI, a fresh install) has no `archive_v1`: there is nothing to move and the table starts
-- empty. Production and the replica have it. A handoff row with no bank or holder name cannot satisfy the table's CHECKs and is
-- left behind (the notice says how many), as is a second row whose number is the same once spaces, dashes and case are ignored.
DO $move$
DECLARE
  v_src   integer;
  v_moved integer;
BEGIN
  IF to_regclass('archive_v1.v2_handoff_bank_accounts') IS NULL THEN
    RETURN;
  END IF;

  CREATE TEMP TABLE _bank_src (bank_name text, account_name text, account_number text, kind text, is_active boolean,
                               sort_order integer) ON COMMIT DROP;
  INSERT INTO _bank_src
  SELECT btrim(h.bank_name), btrim(h.account_name), btrim(h.account_number),
         CASE WHEN to_regclass('archive_v1.company_payment_accounts') IS NOT NULL
                   AND EXISTS (SELECT 1 FROM archive_v1.company_payment_accounts c
                                WHERE btrim(c.account_number) = btrim(h.account_number) AND c.kind = 'wallet')
              THEN 'wallet' ELSE 'bank' END,
         h.is_active, h.sort_order
    FROM archive_v1.v2_handoff_bank_accounts h;
  SELECT count(*) INTO v_src FROM _bank_src;

  INSERT INTO public.company_bank_accounts (bank_name, account_name, account_number, kind, is_active, sort_order)
  SELECT d.bank_name, d.account_name, d.account_number, d.kind::"BankAccountKind", d.is_active,
         (row_number() OVER (ORDER BY d.sort_order, d.account_number))::integer * 10
    FROM (
      SELECT DISTINCT ON (k.key) s.*
        FROM _bank_src s CROSS JOIN LATERAL (SELECT regexp_replace(lower(s.account_number), '[^a-z0-9]', '', 'g') AS key) k
       WHERE k.key <> '' AND coalesce(s.bank_name, '') <> '' AND coalesce(s.account_name, '') <> ''
       ORDER BY k.key, s.is_active DESC, s.sort_order, s.bank_name
    ) d;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  RAISE NOTICE 'v2_catalog_plans: % handoff bank/wallet rows -> % company_bank_accounts rows (% unusable or duplicate rows left behind)',
    v_src, v_moved, v_src - v_moved;
END
$move$;

-- 7. Audit: every change by an editor leaves an audit_logs row -------------------------------------------------------------------
-- Created after the seed and the data move, so those do not write noise. `actor_id` is the signed-in admin (auth.uid()).
CREATE OR REPLACE FUNCTION public._catalog_price_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text;
  v_prev record;
BEGIN
  SELECT code INTO v_code FROM public.catalog_products WHERE id = NEW.product_id;
  SELECT amount, effective_from INTO v_prev FROM public.catalog_prices
   WHERE product_id = NEW.product_id AND id <> NEW.id ORDER BY effective_from DESC LIMIT 1;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('catalog_price_set', 'catalog_product', NEW.product_id, NEW.created_by,
          CASE WHEN v_prev.amount IS NULL THEN NULL ELSE jsonb_build_object('amount', v_prev.amount::text, 'effective_from', v_prev.effective_from) END,
          jsonb_build_object('amount', NEW.amount::text, 'effective_from', NEW.effective_from, 'price_id', NEW.id), v_code);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_catalog_prices_audit AFTER INSERT ON public.catalog_prices
  FOR EACH ROW EXECUTE FUNCTION public._catalog_price_audit();

-- products, plans and bank accounts: one generic row trigger. A no-op write is not a change.
CREATE OR REPLACE FUNCTION public._billing_row_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_action text := TG_ARGV[0];
  v_entity text := TG_ARGV[1];
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES (v_action, v_entity, NEW.id, auth.uid(),
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END, to_jsonb(NEW),
          to_jsonb(NEW) ->> CASE v_entity WHEN 'company_bank_account' THEN 'bank_name' ELSE 'code' END);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_catalog_products_audit AFTER UPDATE ON public.catalog_products
  FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('catalog_product_changed', 'catalog_product');
CREATE TRIGGER trg_plans_audit AFTER UPDATE ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('plan_changed', 'plan');
CREATE TRIGGER trg_company_bank_accounts_audit AFTER INSERT OR UPDATE ON public.company_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('bank_account_changed', 'company_bank_account');

-- 8. Row security and grants ----------------------------------------------------------------------------------------------------
ALTER TABLE public.plans                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_products     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_prices       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_bank_accounts ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.plans, public.catalog_products, public.catalog_prices, public.company_bank_accounts TO service_role;

-- plans: the public sees an active plan; Admin and Finance see all; Admin edits the terms (not the code, the badge or the accounts it is for)
GRANT SELECT ON public.plans TO anon, authenticated;
GRANT UPDATE (name_en, name_am, listing_quota, monthly_boost_credits, max_listing_duration_days, analytics, priority_support,
              allowed_account_types, is_active, sort_order) ON public.plans TO authenticated;
CREATE POLICY plans_select ON public.plans FOR SELECT TO anon, authenticated
  USING (is_active OR public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY plans_update ON public.plans FOR UPDATE TO authenticated
  USING (public._actor_role_in(ARRAY['admin'], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'], true));

-- products: a product is switched on or off, nothing else about it is editable
GRANT SELECT ON public.catalog_products TO anon, authenticated;
GRANT UPDATE (is_active) ON public.catalog_products TO authenticated;
CREATE POLICY catalog_products_select ON public.catalog_products FOR SELECT TO anon, authenticated
  USING (is_active OR public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY catalog_products_update ON public.catalog_products FOR UPDATE TO authenticated
  USING (public._actor_role_in(ARRAY['admin'], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'], true));

-- prices: the public sees the versions already in force of an active product; Admin and Finance see every version, scheduled ones too
GRANT SELECT ON public.catalog_prices TO anon, authenticated;
GRANT INSERT (product_id, amount, effective_from) ON public.catalog_prices TO authenticated;
CREATE POLICY catalog_prices_select ON public.catalog_prices FOR SELECT TO anon, authenticated
  USING ((effective_from <= now() AND EXISTS (SELECT 1 FROM public.catalog_products p WHERE p.id = product_id AND p.is_active))
         OR public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY catalog_prices_insert ON public.catalog_prices FOR INSERT TO authenticated
  WITH CHECK (public._actor_role_in(ARRAY['admin'], true));

-- bank accounts: staff only for now (checkout, S4.2, adds what a buyer with an order may read)
GRANT SELECT ON public.company_bank_accounts TO authenticated;
GRANT INSERT (bank_name, account_name, account_number, kind, is_active, sort_order) ON public.company_bank_accounts TO authenticated;
GRANT UPDATE (bank_name, account_name, account_number, kind, is_active, sort_order) ON public.company_bank_accounts TO authenticated;
CREATE POLICY company_bank_accounts_select ON public.company_bank_accounts FOR SELECT TO authenticated
  USING (public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY company_bank_accounts_insert ON public.company_bank_accounts FOR INSERT TO authenticated
  WITH CHECK (public._actor_role_in(ARRAY['admin'], true));
CREATE POLICY company_bank_accounts_update ON public.company_bank_accounts FOR UPDATE TO authenticated
  USING (public._actor_role_in(ARRAY['admin'], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'], true));

-- 9. VAT (decision Q2) ----------------------------------------------------------------------------------------------------------------
-- The rate a quote extracts from a VAT-inclusive price, as a fraction (0.15 = 15 %). Append-only like every other setting; the
-- invoice (S4.6) copies the rate it was issued at.
ALTER TABLE public.system_configuration
  ADD COLUMN vat_rate numeric(5, 4) NOT NULL DEFAULT 0.15,
  ADD CONSTRAINT ck_sysconfig_vat_rate CHECK (vat_rate >= 0 AND vat_rate <= 1);

CREATE OR REPLACE FUNCTION public._cfg(p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Later stages add their keys here.
  IF p_key NOT IN ('offer_counter_cap', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 END);
END
$function$;
