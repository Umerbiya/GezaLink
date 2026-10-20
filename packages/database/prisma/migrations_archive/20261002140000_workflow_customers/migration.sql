-- Workflow rewrite, Phase 1.2: Customer
-- (docs/new/implementation_plan/stage-1.md §Phase 1.2, workflow_diagnosis.md D7).
--
-- One canonical person record (`customers`) and its contact details
-- (`customer_contacts`). A contact value is unique ACROSS customers: one number
-- belongs to exactly one customer (D7). WhatsApp is a flag on a phone contact,
-- not a separate kind, so "phone +2519… vs WhatsApp +2519…" can never fork one
-- person into two.
--
-- Expand only: nothing reads or writes these tables yet. Phase 1.7's
-- _find_or_create_customer / _link_customer_profile are the only writers; Phase
-- 1.8 populates them. The legacy `customer_identities` / `customer_contact_points`
-- (0 production rows) stay until Stage 5.3.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02):
--   - neither table name exists in `public`;
--   - every constraint/index name below is unused;
--   - "PreferredLanguage" and "CustomerContactChannel" exist (live-schema.sql);
--   - "CustomerStatus" and "ContactKind" come from 20261002130000_workflow_enums.
--
-- Constraint names are explicit (fk_*/uq_*/ck_*) and mirrored in schema.prisma's
-- `map:` arguments, so `prisma migrate diff` reports no drift for them. CHECK
-- constraints and the partial unique index are not expressible in Prisma; Prisma
-- neither models nor drops them (same as the live uq_broker_app_pending).

-- ---------------------------------------------------------------------------
-- customers
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."customers" (
    "id"                 UUID NOT NULL DEFAULT gen_random_uuid(),
    -- Nullable: a guest dial tap identifies a phone before anyone has a name.
    -- Required before a requirement can go `active` (enforced in
    -- _transition_requirement, Phase 1.7), not here.
    "full_name"          TEXT,
    "status"             "public"."CustomerStatus" NOT NULL DEFAULT 'active',
    "blocked_reason"     TEXT,
    "preferred_language" "public"."PreferredLanguage",
    -- phone | whatsapp | telegram (the existing enum, shared with the legacy
    -- customer_identities.preferred_channel it replaces).
    "preferred_channel"  "public"."CustomerContactChannel",
    -- The signed-in person, once linked. Set ONLY by _link_customer_profile via a
    -- verified phone/email (Phase 1.7), never from an unverified claim.
    "profile_id"         UUID,
    -- Merge target. A merged customer is read-only (trg_customer_merged_readonly, 1.6).
    "merged_into_id"     UUID,
    "created_by_id"      UUID,
    "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_customer_blocked_reason"  CHECK ("status" <> 'blocked' OR "blocked_reason" IS NOT NULL),
    CONSTRAINT "ck_customer_merged_inactive" CHECK ("merged_into_id" IS NULL OR "status" = 'inactive'),
    CONSTRAINT "ck_customer_not_self_merged" CHECK ("merged_into_id" IS DISTINCT FROM "id")
);

-- One profile is one person, so it links to at most one customer.
CREATE UNIQUE INDEX "uq_customer_profile" ON "public"."customers" ("profile_id");

ALTER TABLE "public"."customers"
    ADD CONSTRAINT "fk_customer_profile" FOREIGN KEY ("profile_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- NO ACTION on delete: a customer that others were merged into cannot be deleted
-- out from under them.
ALTER TABLE "public"."customers"
    ADD CONSTRAINT "fk_customer_merged_into" FOREIGN KEY ("merged_into_id")
    REFERENCES "public"."customers" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "public"."customers"
    ADD CONSTRAINT "fk_customer_created_by" FOREIGN KEY ("created_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- customer_contacts
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."customer_contacts" (
    "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "kind"        "public"."ContactKind" NOT NULL,
    -- Normalized, NEVER raw operator input (an unnormalized value forks one person
    -- into several customers):
    --   phone    → +251XXXXXXXXX (packages/core-sdk normalizeMsisdn; the SQL
    --              _normalize_phone in Phase 1.7 is byte-identical to it)
    --   email    → lower(email)
    --   telegram → lower(handle), no leading @
    "value"       TEXT NOT NULL,
    "is_whatsapp" BOOLEAN NOT NULL DEFAULT false,
    "is_primary"  BOOLEAN NOT NULL DEFAULT false,
    -- Set only from an OTP-verified profile phone / verified email.
    "verified_at" TIMESTAMPTZ(6),
    "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id"),
    -- ONE number → ONE customer (D7). Across customers, not just within one: a
    -- second customer claiming the same value is the ambiguity that must reach a
    -- human (_find_or_create_customer's customer_merge_review), so the database
    -- refuses it rather than letting a resolver guess.
    CONSTRAINT "uq_customer_contact_kind_value" UNIQUE ("kind", "value"),
    CONSTRAINT "ck_whatsapp_is_phone"  CHECK (NOT "is_whatsapp" OR "kind" = 'phone'),
    CONSTRAINT "ck_phone_normalized"   CHECK ("kind" <> 'phone' OR "value" ~ '^\+251[0-9]{9}$'),
    CONSTRAINT "ck_email_normalized"   CHECK ("kind" <> 'email' OR "value" = lower("value"))
);

-- At most one primary contact per kind per customer.
CREATE UNIQUE INDEX "uq_customer_primary_contact"
    ON "public"."customer_contacts" ("customer_id", "kind") WHERE "is_primary";

CREATE INDEX "ix_customer_contacts_customer" ON "public"."customer_contacts" ("customer_id");

ALTER TABLE "public"."customer_contacts"
    ADD CONSTRAINT "fk_customer_contact_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- RBAC: deny-all. RLS on with NO policy, explicit revokes, service_role only.
-- Reads come through Stage 2 domain functions (SECURITY DEFINER), never PostgREST
-- or a client role. Same block as the ba_* tables in
-- 20260928120000_better_auth_identity, for the same reason: Supabase's DEFAULT
-- PRIVILEGES grant anon/authenticated at creation time unless revoked.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH t IN ARRAY ARRAY['customers', 'customer_contacts']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    IF has_owner THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO gezalink_owner', t);
    END IF;

    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
    -- The in-process Prisma client and the backfill script connect as
    -- service_role (BYPASSRLS), so the policy-less RLS above does not block them.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    END IF;
  END LOOP;
END
$$;

COMMENT ON TABLE public.customers IS
  'Workflow rewrite canonical person record (Phase 1.2). Replaces customer_identities '
  '(dropped Stage 5.3). Deny-all RLS; written only via SECURITY DEFINER core functions.';
COMMENT ON TABLE public.customer_contacts IS
  'Normalized contact details of a customer. UNIQUE (kind, value) across customers: '
  'one number belongs to exactly one customer (D7). WhatsApp is is_whatsapp on a phone row.';
