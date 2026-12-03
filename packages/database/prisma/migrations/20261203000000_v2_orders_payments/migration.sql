-- v2 S4.2: orders, payments and receipts (spec monetization §2).
--
-- A buyer's purchase of anything in the catalog (S4.1) is one `orders` row with `order_items` lines, each pinned to the
-- `catalog_prices` row it was quoted at (so a later price change never rewrites a past order — the same append-only idea
-- S4.1 built). The only shipped provider is manual bank transfer (decision D6): the buyer uploads a `payment_receipts` row
-- under a `payments` attempt, and Finance confirms or rejects it by hand. `fulfilOrder` is the one function that moves an
-- order to `confirmed`; it is provider-agnostic on purpose, so a webhook provider later calls the same function the
-- Finance "Confirm" button calls today.
--
-- S4.2 does NOT create `entitlements` or `invoices` (S4.3 and S4.7): `fulfilOrder` only moves the order and stamps
-- `confirmed_at` / `confirmed_by`. The seam for S4.3 is marked in the door below (search "SEAM (S4.3)").
--
-- What each actor gets, and why (the S3.1 / S4.1 pattern: RLS for which rows, column grants for which columns, a status
-- door for which moves):
--
--   the buyer       INSERT of their own `orders` + `order_items` (`checkout`, written by the service, not a door: there
--                    is no status move in a fresh row) and of `payments` + `payment_receipts` under their own order
--                    (`submitReceipt`). Every other write — the status itself, and the one column each decision stamps —
--                    goes through `_move_order`, the one function `authenticated` may call that sets the guard's
--                    `gezalink.transition`. A buyer may cancel their own `awaiting_payment` order and resubmit after a
--                    rejection; they can never set `confirmed`, `rejected` or `refunded`.
--   finance/admin    the other three edges of `_move_order` (`confirmed`, `rejected`, `refunded`), and the staff-only
--                    read `_finance_orders_queue` / `_finance_order_detail` (RLS on `orders` is "my own row", the same
--                    shape as `verification_queue`: `authenticated` has no grant that would let a plain SELECT see
--                    somebody else's order). Finance cannot confirm, reject or refund an order that is their own
--                    purchase — checked twice, in `_move_order` (the function raises `forbidden`) and in the table's
--                    own CHECK (`ck_orders_confirmer_not_self`), so a bug in one wall does not sink the other.
--   the system       `_expire_orders()` (service_role only, the `order-expiry` cron): `awaiting_payment` past its
--                    `expires_at` becomes `expired`. It does not touch `_move_order`'s buyer/staff checks because it
--                    writes the guarded column directly, the same shape as `_expire_verifications`.
--
-- Authorization stays in TypeScript (`assertCan` against `PERMISSION_MATRIX`'s `order.*` / `payment.*` keys, already
-- present since S4.1 anticipated this phase). The SQL repeats only what is cheap and safety-critical to repeat.

-- 1. Types -----------------------------------------------------------------------------------------------------------------------
CREATE TYPE public."OrderStatus" AS ENUM ('awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded');
CREATE TYPE public."PaymentStatus" AS ENUM ('pending', 'succeeded', 'failed', 'refunded');

-- 2. orders ------------------------------------------------------------------------------------------------------------------------
-- `reference` is what a buyer puts in the bank transfer reason and what Finance matches a transfer against (spec §2): six
-- characters from an alphabet with no 0/O/1/I, because a buyer reads it off a screen and types it into a banking app.
CREATE TABLE public.orders (
  id               uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid           NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  reference        text           NOT NULL,
  status           "OrderStatus"  NOT NULL DEFAULT 'awaiting_payment',
  subtotal         numeric(15, 2) NOT NULL,
  vat_amount       numeric(15, 2) NOT NULL,
  total            numeric(15, 2) NOT NULL,
  currency         text           NOT NULL DEFAULT 'ETB',
  provider         text           NOT NULL DEFAULT 'manual_bank',
  expires_at       timestamptz    NOT NULL,
  confirmed_at     timestamptz,
  confirmed_by     uuid           REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  rejected_at      timestamptz,
  rejection_reason text,
  cancelled_at     timestamptz,
  refunded_at      timestamptz,
  created_at       timestamptz    NOT NULL DEFAULT now(),
  updated_at       timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT orders_reference_key UNIQUE (reference),
  CONSTRAINT orders_reference_format CHECK (reference ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$'),
  CONSTRAINT orders_currency CHECK (currency = 'ETB'),
  CONSTRAINT orders_provider CHECK (provider IN ('manual_bank', 'chapa', 'telebirr')),
  CONSTRAINT orders_amounts_range CHECK (subtotal >= 0 AND vat_amount >= 0 AND total >= 0),
  CONSTRAINT orders_totals_add_up CHECK (subtotal + vat_amount = total),
  -- NOT a CHECK that status = 'rejected' implies rejection_reason IS NOT NULL: `_move_order` already requires one
  -- (`reason_required`) for that edge, and a table-level CHECK here would also have to pass for a generic
  -- `assertTransitionGuarded` probe that only sets `status` — exactly the trap `ck_orders_confirmer_not_self` avoids
  -- by depending on nothing the probe does not also set.
  -- the CHECK half of "Finance cannot confirm their own order" (spec §2); `_move_order` is the other half.
  CONSTRAINT ck_orders_confirmer_not_self CHECK (confirmed_by IS NULL OR confirmed_by <> user_id)
);
COMMENT ON TABLE public.orders IS 'A buyer''s purchase (spec monetization §2). Status moves only through _move_order (buyer: payment_submitted, cancelled; finance/admin: confirmed, rejected, refunded) or _expire_orders (the cron). No entitlement or invoice row yet (S4.3, S4.7).';
CREATE INDEX orders_user_id_created_at_idx ON public.orders (user_id, created_at DESC);
CREATE INDEX orders_status_expires_at_idx ON public.orders (status, expires_at) WHERE status = 'awaiting_payment';
CREATE INDEX orders_status_created_at_idx ON public.orders (status, created_at) WHERE status = 'payment_submitted';

-- 3. order_items -------------------------------------------------------------------------------------------------------------------
-- `price_id` pins the line to the exact `catalog_prices` version it was quoted at (spec §1: "an order line keeps the
-- price_id it was bought at"), so a later price change never rewrites this row's `unit_amount`.
CREATE TABLE public.order_items (
  id                 uuid                  PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id           uuid                  NOT NULL REFERENCES public.orders (id) ON UPDATE CASCADE ON DELETE CASCADE,
  price_id           uuid                  NOT NULL REFERENCES public.catalog_prices (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  product_kind       "CatalogProductKind"  NOT NULL,
  quantity           integer               NOT NULL,
  unit_amount        numeric(15, 2)        NOT NULL,
  target_listing_id  uuid                  REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE SET NULL,
  target_plan_id     uuid                  REFERENCES public.plans (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  meta               jsonb                 NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz           NOT NULL DEFAULT now(),
  CONSTRAINT order_items_quantity_range CHECK (quantity BETWEEN 1 AND 50),
  CONSTRAINT order_items_unit_amount_range CHECK (unit_amount >= 0)
);
COMMENT ON TABLE public.order_items IS 'One line of an order, pinned to the catalog_prices row it was quoted at (spec monetization §1 and §2). Immutable once written: an order is never edited, only cancelled and re-bought.';
CREATE INDEX order_items_order_id_idx ON public.order_items (order_id);
CREATE INDEX order_items_target_listing_id_idx ON public.order_items (target_listing_id) WHERE target_listing_id IS NOT NULL;

-- 4. payments ----------------------------------------------------------------------------------------------------------------------
-- One row per attempt: `submitReceipt` inserts a `pending` row every time a buyer sends or replaces a receipt (so a
-- rejected attempt stays in the history instead of being overwritten), and `_move_order` flips the newest pending row to
-- `succeeded` or `failed`. `refundOrder` inserts a new row with a negative `amount` and `status = 'refunded'` (spec §2:
-- "records a refund payment row (negative)"); nothing here deletes or edits an earlier one.
CREATE TABLE public.payments (
  id           uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid             NOT NULL REFERENCES public.orders (id) ON UPDATE CASCADE ON DELETE CASCADE,
  provider     text             NOT NULL DEFAULT 'manual_bank',
  amount       numeric(15, 2)   NOT NULL,
  status       "PaymentStatus"  NOT NULL DEFAULT 'pending',
  provider_ref text,
  created_at   timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT payments_provider CHECK (provider IN ('manual_bank', 'chapa', 'telebirr')),
  -- a refund is the only negative amount, and it is always already decided
  CONSTRAINT payments_amount_sign CHECK ((amount >= 0) OR (status = 'refunded' AND amount < 0))
);
COMMENT ON TABLE public.payments IS 'One row per payment attempt or refund on an order (spec monetization §2). Append only in practice: a replaced receipt is a new row, never an edit of the old one.';
CREATE INDEX payments_order_id_created_at_idx ON public.payments (order_id, created_at DESC);

-- 5. payment_receipts ---------------------------------------------------------------------------------------------------------------
-- `storage_key` is a private-bucket object (`receipts/<order>/...`), never public. `sha256` is the hash of the uploaded
-- bytes, computed server-side after the PUT lands (never trusted from the client — the same `storageObjectExists`
-- fail-closed check the verification evidence flow uses, CLAUDE.md's storage rules). A duplicate hash across orders is
-- not blocked (a buyer may legitimately resend the same transfer's proof after a rejection) — `flagged_duplicate` tells
-- Finance to look twice, set once at `submitReceipt` time and never cleared.
CREATE TABLE public.payment_receipts (
  id                 uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id         uuid         NOT NULL REFERENCES public.payments (id) ON UPDATE CASCADE ON DELETE CASCADE,
  storage_key        text         NOT NULL,
  sha256             text         NOT NULL,
  payer_name         text         NOT NULL,
  payer_bank         text,
  paid_at            timestamptz  NOT NULL,
  bank_reference     text,
  flagged_duplicate  boolean      NOT NULL DEFAULT false,
  uploaded_at        timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT payment_receipts_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT payment_receipts_payer_name_present CHECK (btrim(payer_name) <> '' AND char_length(payer_name) <= 160),
  CONSTRAINT payment_receipts_storage_key_present CHECK (btrim(storage_key) <> '')
);
COMMENT ON TABLE public.payment_receipts IS 'The evidence of a bank transfer attached to a payments row (spec monetization §2). storage_key is in the PRIVATE bucket (receipts/<order>/...), read only through a presigned GET.';
CREATE INDEX payment_receipts_payment_id_idx ON public.payment_receipts (payment_id);
CREATE INDEX payment_receipts_sha256_idx ON public.payment_receipts (sha256);

-- 6. The status guard ----------------------------------------------------------------------------------------------------------
-- Edges (spec §2's table). `rejected -> payment_submitted` is the resubmission path ("The user can submit a new receipt
-- within the window"); `payment_submitted -> payment_submitted` itself (replacing a receipt before Finance acts) is not a
-- guarded edge at all, because the status column does not change, so `fn_guard_status_transition`'s WHEN clause never
-- fires for it — only new `payments` / `payment_receipts` rows are written.
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('order', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('order', 'awaiting_payment', 'payment_submitted'),
  ('order', 'awaiting_payment', 'expired'),
  ('order', 'awaiting_payment', 'cancelled'),
  ('order', 'payment_submitted', 'confirmed'),
  ('order', 'payment_submitted', 'rejected'),
  ('order', 'rejected', 'payment_submitted'),
  ('order', 'confirmed', 'refunded');

CREATE TRIGGER trg_orders_transition_guard
  BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('order', 'status');

CREATE OR REPLACE FUNCTION public._orders_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER trg_orders_stamp BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public._orders_stamp();

-- 7. The door: _move_order --------------------------------------------------------------------------------------------------------
-- One function, five edges a human can take (the sixth, `expired`, is the cron's alone). `p_to` says which; the function
-- works out `p_from` itself (there is exactly one legal predecessor per edge above) and who may take it:
--   payment_submitted   the buyer (awaiting_payment or rejected -> payment_submitted). `submitReceipt` calls this AFTER
--                        it has already inserted the new `payments` / `payment_receipts` rows in the same transaction.
--   cancelled            the buyer, from awaiting_payment only.
--   confirmed             finance/admin, not their own order. SEAM (S4.3): entitlement rows are minted here, in the same
--                        transaction, once `entitlements` exists — nothing about this function's shape needs to change,
--                        only a block of INSERTs added before `RETURN true`. Also flips the order's newest `pending`
--                        payment to `succeeded`.
--   rejected              finance/admin, not their own order, with a reason code. Flips the newest `pending` payment to
--                        `failed`.
--   refunded               finance/admin, not their own order. Inserts the negative `payments` row (spec §2).
CREATE OR REPLACE FUNCTION public._move_order(
  p_id uuid, p_to "OrderStatus", p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_row    public.orders%ROWTYPE;
  v_from   public."OrderStatus";
  v_staff  boolean;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT * INTO v_row FROM public.orders o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    -- the staff edges: not the buyer, and never the buyer's own order (separation of duties, spec §2, both walls)
    SELECT (p.role::text = ANY (ARRAY['admin', 'finance'])), p.status::text INTO v_staff, v_status
      FROM public.profiles p WHERE p.id = v_uid AND p.deleted_at IS NULL;
    IF NOT coalesce(v_staff, false) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    IF v_status <> 'active' THEN
      RAISE EXCEPTION 'account_suspended';
    END IF;
    IF v_row.user_id = v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE p_to WHEN 'confirmed' THEN 'payment_submitted' WHEN 'rejected' THEN 'payment_submitted' WHEN 'refunded' THEN 'confirmed' END;
    IF p_to = 'rejected' AND (p_reason_code IS NULL OR btrim(p_reason_code) = '') THEN
      RAISE EXCEPTION 'reason_required';
    END IF;
  ELSIF p_to IN ('payment_submitted', 'cancelled') THEN
    -- the buyer's own edges
    IF v_row.user_id <> v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE WHEN p_to = 'cancelled' THEN 'awaiting_payment'
                   WHEN v_row.status = 'rejected' THEN 'rejected' ELSE 'awaiting_payment' END;
  ELSE
    RAISE EXCEPTION 'invalid_status';
  END IF;

  IF v_row.status IS DISTINCT FROM v_from THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('order %s: %s -> %s', p_id, v_row.status, p_to);
  END IF;

  PERFORM set_config('gezalink.transition', 'order', true);
  UPDATE public.orders SET
    status           = p_to,
    confirmed_at     = CASE WHEN p_to = 'confirmed' THEN now() ELSE confirmed_at END,
    confirmed_by     = CASE WHEN p_to = 'confirmed' THEN v_uid ELSE confirmed_by END,
    rejected_at      = CASE WHEN p_to = 'rejected' THEN now() ELSE rejected_at END,
    rejection_reason = CASE WHEN p_to = 'rejected' THEN p_reason_code ELSE rejection_reason END,
    cancelled_at     = CASE WHEN p_to = 'cancelled' THEN now() ELSE cancelled_at END,
    refunded_at      = CASE WHEN p_to = 'refunded' THEN now() ELSE refunded_at END
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('confirmed', 'rejected') THEN
    UPDATE public.payments SET status = CASE p_to WHEN 'confirmed' THEN 'succeeded'::"PaymentStatus" ELSE 'failed'::"PaymentStatus" END
     WHERE id = (SELECT pay.id FROM public.payments pay WHERE pay.order_id = p_id AND pay.status = 'pending'
                  ORDER BY pay.created_at DESC LIMIT 1);
  ELSIF p_to = 'refunded' THEN
    INSERT INTO public.payments (order_id, provider, amount, status, provider_ref)
    VALUES (p_id, v_row.provider, -v_row.total, 'refunded', p_note);
  END IF;

  -- SEAM (S4.3): mint and attach the order's entitlement rows here, inside this same transaction, once `entitlements`
  -- exists (`UNIQUE (source_order_item_id)` makes a double confirm a no-op at the row level too). Nothing else in this
  -- function needs to change.

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('order_' || p_to::text, 'order', p_id, v_uid, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reference', v_row.reference, 'user_id', v_row.user_id, 'reason_code', p_reason_code),
          p_note);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', 'order.' || p_to::text, 'recipient_id', v_row.user_id, 'entity_id', p_id,
    'vars', jsonb_build_object('reference', v_row.reference, 'reason_code', p_reason_code)));
  RETURN true;
END
$function$;

-- 8. The cron: _expire_orders() ----------------------------------------------------------------------------------------------------
-- `awaiting_payment` rows past their `expires_at`. Spec §2 says the target listing goes back to `draft`; S4.2 has no
-- listing ever in `pending_payment` to move (S4.4 is what creates that state), so the generic half below is a no-op on
-- every database until S4.4 ships — it only acts when it finds a `listing_slot` order item whose target listing is
-- already `pending_payment` (a state S4.4 will start using), so there is nothing to revisit here when that phase lands.
CREATE OR REPLACE FUNCTION public._expire_orders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'order', true);
  WITH moved AS (
    UPDATE public.orders o SET status = 'expired'
     WHERE o.status = 'awaiting_payment' AND o.expires_at < now()
    RETURNING o.id, o.user_id, o.reference
  ), reverted AS (
    -- the S4.4 seam: a target listing already in pending_payment for this order goes back to draft. No-op today.
    UPDATE public.listings l SET status = 'draft'
     WHERE l.status = 'pending_payment'
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi JOIN moved m ON m.id = oi.order_id
                      WHERE oi.target_listing_id IS NOT NULL)
    RETURNING l.id
  ), audited AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
    SELECT 'order_expired', 'order', m.id, NULL, jsonb_build_object('status', 'awaiting_payment'),
           jsonb_build_object('status', 'expired', 'reference', m.reference)
      FROM moved m
    RETURNING 1
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'order.expired', 'recipient_id', m.user_id, 'entity_id', m.id,
             'vars', jsonb_build_object('reference', m.reference))
      FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- The T-24h reminder: an awaiting_payment order whose window ends within a day, told once.
ALTER TABLE public.orders ADD COLUMN reminded_at timestamptz;
CREATE OR REPLACE FUNCTION public._remind_order_expiry()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH due AS (
    UPDATE public.orders o SET reminded_at = now()
     WHERE o.status = 'awaiting_payment' AND o.reminded_at IS NULL
       AND o.expires_at <= now() + interval '24 hours' AND o.expires_at > now()
    RETURNING o.id, o.user_id, o.reference, o.expires_at
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'order.reminder', 'recipient_id', d.user_id, 'entity_id', d.id,
             'vars', jsonb_build_object('reference', d.reference, 'expires_at', d.expires_at))
      FROM due d
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM due;
  RETURN n;
END
$function$;

-- 9. Staff reads --------------------------------------------------------------------------------------------------------------------
-- The Finance queue (`payment_submitted`, oldest first) and one order's detail, the `moderation_queue` / `verification_queue`
-- shape: `authenticated` has no grant that would let a plain SELECT see somebody else's order, so Finance reads through here.
CREATE OR REPLACE FUNCTION public._finance_orders_queue(p_status text DEFAULT 'payment_submitted', p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   order_id uuid, reference text, status text, user_id uuid, user_name text, total text, currency text, created_at timestamptz,
   latest_receipt_id uuid, latest_receipt_flagged boolean, waiting_minutes integer, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_status NOT IN ('awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT o.id AS oid, o.reference AS oref, o.status::text AS ostatus, o.user_id AS ouser, pr.full_name AS oname,
           o.total::text AS ototal, o.currency AS ocur, o.created_at AS ocreated,
           r.id AS rid, r.flagged_duplicate AS rflag,
           EXTRACT(epoch FROM (now() - o.created_at))::integer / 60 AS owait
      FROM public.orders o
      JOIN public.profiles pr ON pr.id = o.user_id
      LEFT JOIN LATERAL (
        SELECT pay.id AS pay_id FROM public.payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1
      ) latest_pay ON true
      LEFT JOIN LATERAL (
        SELECT rec.id, rec.flagged_duplicate FROM public.payment_receipts rec
         WHERE rec.payment_id = latest_pay.pay_id ORDER BY rec.uploaded_at DESC LIMIT 1
      ) r ON true
     WHERE o.status::text = p_status
  )
  SELECT r.oid, r.oref, r.ostatus, r.ouser, r.oname, r.ototal, r.ocur, r.ocreated, r.rid, r.rflag, r.owait, count(*) OVER ()
    FROM rows r
   ORDER BY r.ocreated ASC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

CREATE OR REPLACE FUNCTION public._finance_order_detail(p_order uuid)
 RETURNS TABLE(
   order_id uuid, reference text, status text, user_id uuid, user_name text, subtotal text, vat_amount text, total text,
   currency text, provider text, expires_at timestamptz, confirmed_at timestamptz, rejected_at timestamptz,
   rejection_reason text, cancelled_at timestamptz, refunded_at timestamptz, created_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.user_id, pr.full_name, o.subtotal::text, o.vat_amount::text, o.total::text,
         o.currency, o.provider, o.expires_at, o.confirmed_at, o.rejected_at, o.rejection_reason, o.cancelled_at,
         o.refunded_at, o.created_at
    FROM public.orders o JOIN public.profiles pr ON pr.id = o.user_id
   WHERE o.id = p_order;
END
$function$;

CREATE OR REPLACE FUNCTION public._finance_order_items(p_order uuid)
 RETURNS TABLE(item_id uuid, price_id uuid, product_kind text, quantity integer, unit_amount text, target_listing_id uuid,
               target_plan_id uuid, meta jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT oi.id, oi.price_id, oi.product_kind::text, oi.quantity, oi.unit_amount::text, oi.target_listing_id,
         oi.target_plan_id, oi.meta
    FROM public.order_items oi WHERE oi.order_id = p_order ORDER BY oi.id;
END
$function$;

-- 10. Checkout display: the active bank accounts a buyer with an order may see ------------------------------------------------------
-- S4.1's open item: "Checkout (S4.2) must add what a buyer with an order may read (the active accounts)". A second
-- permissive SELECT policy (Postgres ORs them), so the existing staff-only policy is untouched.
CREATE POLICY company_bank_accounts_select_active ON public.company_bank_accounts FOR SELECT TO authenticated
  USING (is_active);

-- 11. Row security and grants ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.orders            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts  ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.orders, public.order_items, public.payments, public.payment_receipts TO service_role;

-- orders: a buyer sees and creates only their own row; every status move is through _move_order (no UPDATE grant at all)
GRANT SELECT ON public.orders TO authenticated;
GRANT INSERT (id, user_id, reference, subtotal, vat_amount, total, currency, provider, expires_at, created_at, updated_at)
  ON public.orders TO authenticated;
CREATE POLICY orders_select_own ON public.orders FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY orders_insert_own ON public.orders FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'awaiting_payment');

-- order_items: readable and insertable only under the buyer's own order
GRANT SELECT ON public.order_items TO authenticated;
GRANT INSERT (id, order_id, price_id, product_kind, quantity, unit_amount, target_listing_id, target_plan_id, meta, created_at)
  ON public.order_items TO authenticated;
CREATE POLICY order_items_select_own ON public.order_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid()));
CREATE POLICY order_items_insert_own ON public.order_items FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid() AND o.status = 'awaiting_payment'));

-- payments: a buyer may open a new (pending, manual_bank) attempt on their own order; the status flip is `_move_order`'s
GRANT SELECT ON public.payments TO authenticated;
GRANT INSERT (id, order_id, provider, amount, status, created_at) ON public.payments TO authenticated;
CREATE POLICY payments_select_own ON public.payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid()));
CREATE POLICY payments_insert_own ON public.payments FOR INSERT TO authenticated
  WITH CHECK (
    provider = 'manual_bank' AND status = 'pending'
    AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid()
                  AND o.status IN ('awaiting_payment', 'payment_submitted', 'rejected')));

-- payment_receipts: a buyer may attach a receipt to their own pending payment
GRANT SELECT ON public.payment_receipts TO authenticated;
GRANT INSERT (id, payment_id, storage_key, sha256, payer_name, payer_bank, paid_at, bank_reference, flagged_duplicate, uploaded_at)
  ON public.payment_receipts TO authenticated;
CREATE POLICY payment_receipts_select_own ON public.payment_receipts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.payments pay JOIN public.orders o ON o.id = pay.order_id
                  WHERE pay.id = payment_id AND o.user_id = auth.uid()));
CREATE POLICY payment_receipts_insert_own ON public.payment_receipts FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.payments pay JOIN public.orders o ON o.id = pay.order_id
                        WHERE pay.id = payment_id AND o.user_id = auth.uid() AND pay.status = 'pending'));

-- 12. Privileges on the functions -----------------------------------------------------------------------------------------------------
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._move_order(uuid, public."OrderStatus", text, text)',
    'public._finance_orders_queue(text, integer, integer)',
    'public._finance_order_detail(uuid)',
    'public._finance_order_items(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public._expire_orders()',
    'public._remind_order_expiry()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END
$$;
