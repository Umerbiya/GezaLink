-- S4.7 Invoices and the finance console (spec monetization §2 and §8, decision Q2).
--
-- What this adds, in the order of the file:
--   1. company_profile      the seller's details printed on an invoice (one row, Admin edits it).
--   2. billing_details      what a buyer wants printed as "billed to" (name, optional TIN, address); their own row.
--   3. invoice_counters,    a gapless yearly sequence: `GZ-INV-YYYY-NNNNNN`, assigned by `_issue_invoice` INSIDE the transaction of the
--      invoices             order's confirmation (`_move_order`), so a confirmation that rolls back gives its number back, and two
--                           confirmations in the same year queue on the one counter row. The invoice is a snapshot: the seller, the
--                           buyer, the lines and the VAT rate are copied at issue, and a trigger refuses every later edit but the
--                           PDF keys and `refunded_at`. A refund keeps the invoice (its number is spent) and marks it.
--   4. The PDF job          `_issue_invoice` queues `invoice.render` on `job_outbox`; `apps/api` renders both languages into the
--                           PRIVATE bucket (`invoices/<year>/<number>.<locale>.pdf`). A failed render never blocks a confirmation.
--   5. _move_order          the S4.4 door with two lines added: the invoice on `confirmed`, `refunded_at` on `refunded`.
--   6. Staff reads          the Finance console's queue (now with the time since the receipt arrived), the orders list, one order's
--                           receipts, the other orders that carry the same receipt file, the buyer's history, the invoices list and
--                           the revenue report. All start with `_require_staff({admin, finance})`: `authenticated` has no grant that
--                           lets a plain SELECT see another buyer's rows.
--
-- Decision Q2 is still open, so this ships its default: a number format `GZ-INV-YYYY-NNNNNN` (the calendar year in Addis Ababa), VAT
-- shown as a rate, the buyer's TIN optional, and the seller's TIN optional (printed when Admin sets it).
--
-- Credit notes are NOT issued: a refund marks the invoice (`refunded_at`) and writes the negative payment row S4.2 already writes. See
-- docs/nov_30/stage_4_status.md (S4.7, deviations).

-- 1. company_profile ------------------------------------------------------------------------------------------------------------
CREATE TABLE public.company_profile (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name  text        NOT NULL DEFAULT 'Gezalink',
  tin         text,
  address     text,
  email       text,
  phone       text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_profile_legal_name CHECK (btrim(legal_name) <> '' AND char_length(legal_name) <= 160),
  CONSTRAINT company_profile_tin CHECK (tin IS NULL OR tin ~ '^[0-9A-Za-z-]{5,20}$'),
  CONSTRAINT company_profile_address CHECK (address IS NULL OR char_length(address) <= 300),
  CONSTRAINT company_profile_email CHECK (email IS NULL OR char_length(email) <= 120),
  CONSTRAINT company_profile_phone CHECK (phone IS NULL OR char_length(phone) <= 40)
);
COMMENT ON TABLE public.company_profile IS 'The seller on an invoice (S4.7): one row. An invoice copies it when it is issued, so editing it never rewrites an invoice.';
CREATE UNIQUE INDEX company_profile_singleton ON public.company_profile ((true));
INSERT INTO public.company_profile (legal_name) VALUES ('Gezalink');
CREATE TRIGGER trg_company_profile_stamp BEFORE UPDATE ON public.company_profile
  FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();
CREATE TRIGGER trg_company_profile_audit AFTER UPDATE ON public.company_profile
  FOR EACH ROW EXECUTE FUNCTION public._billing_row_audit('company_profile_changed', 'company_profile');

-- 2. billing_details -------------------------------------------------------------------------------------------------------------
CREATE TABLE public.billing_details (
  profile_id  uuid        PRIMARY KEY REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  legal_name  text,
  tin         text,
  address     text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_details_legal_name CHECK (legal_name IS NULL OR (btrim(legal_name) <> '' AND char_length(legal_name) <= 160)),
  CONSTRAINT billing_details_tin CHECK (tin IS NULL OR tin ~ '^[0-9A-Za-z-]{5,20}$'),
  CONSTRAINT billing_details_address CHECK (address IS NULL OR char_length(address) <= 300)
);
COMMENT ON TABLE public.billing_details IS 'What a buyer wants printed as "billed to" on their invoices (S4.7, decision Q2: the TIN is optional). Copied onto an invoice when it is issued.';
CREATE TRIGGER trg_billing_details_stamp BEFORE UPDATE ON public.billing_details
  FOR EACH ROW EXECUTE FUNCTION public._billing_stamp();

-- 3. invoices --------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.invoice_counters (
  year      integer PRIMARY KEY,
  last_seq  integer NOT NULL DEFAULT 0,
  CONSTRAINT invoice_counters_range CHECK (year BETWEEN 2000 AND 9999 AND last_seq >= 0)
);
COMMENT ON TABLE public.invoice_counters IS 'The last invoice number used in each year (S4.7). Only _issue_invoice writes it, inside the confirming transaction: the row lock serialises two confirmations and a rollback undoes the increment, which is what keeps the sequence gapless.';

CREATE TABLE public.invoices (
  id               uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid           NOT NULL REFERENCES public.orders (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  user_id          uuid           NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  year             integer        NOT NULL,
  seq              integer        NOT NULL,
  number           text           NOT NULL,
  issued_at        timestamptz    NOT NULL DEFAULT now(),
  buyer_name       text           NOT NULL,
  buyer_tin        text,
  buyer_address    text,
  seller           jsonb          NOT NULL,
  lines            jsonb          NOT NULL,
  vat_rate         numeric(5, 4)  NOT NULL,
  subtotal         numeric(15, 2) NOT NULL,
  vat_amount       numeric(15, 2) NOT NULL,
  total            numeric(15, 2) NOT NULL,
  currency         text           NOT NULL DEFAULT 'ETB',
  pdf_key_en       text,
  pdf_key_am       text,
  pdf_rendered_at  timestamptz,
  refunded_at      timestamptz,
  CONSTRAINT invoices_order_id_key UNIQUE (order_id),
  CONSTRAINT invoices_number_key UNIQUE (number),
  CONSTRAINT invoices_year_seq_key UNIQUE (year, seq),
  CONSTRAINT invoices_number_format CHECK (number = 'GZ-INV-' || year::text || '-' || lpad(seq::text, 6, '0')),
  CONSTRAINT invoices_seq_positive CHECK (seq >= 1),
  CONSTRAINT invoices_currency CHECK (currency = 'ETB'),
  CONSTRAINT invoices_vat_rate_range CHECK (vat_rate >= 0 AND vat_rate <= 1),
  CONSTRAINT invoices_totals_add_up CHECK (subtotal + vat_amount = total),
  CONSTRAINT invoices_lines_array CHECK (jsonb_typeof(lines) = 'array'),
  CONSTRAINT invoices_pdf_keys_private CHECK (
    (pdf_key_en IS NULL OR pdf_key_en LIKE 'invoices/%') AND (pdf_key_am IS NULL OR pdf_key_am LIKE 'invoices/%'))
);
COMMENT ON TABLE public.invoices IS 'One invoice per confirmed order (S4.7, spec monetization §2). A snapshot, numbered GZ-INV-YYYY-NNNNNN without gaps, issued inside the confirming transaction. Never edited (only the PDF keys and refunded_at move) and never deleted.';
CREATE INDEX invoices_user_id_issued_at_idx ON public.invoices (user_id, issued_at DESC);
CREATE INDEX invoices_issued_at_idx ON public.invoices (issued_at DESC);

-- An invoice is a tax document: no delete, no truncate, and no edit but the render result and the refund mark.
CREATE OR REPLACE FUNCTION public._invoice_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'pdf_key_en' - 'pdf_key_am' - 'pdf_rendered_at' - 'refunded_at')
       = (to_jsonb(OLD) - 'pdf_key_en' - 'pdf_key_am' - 'pdf_rendered_at' - 'refunded_at')
       AND (OLD.refunded_at IS NULL OR NEW.refunded_at IS NOT DISTINCT FROM OLD.refunded_at) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'invoice_immutable' USING ERRCODE = 'P0001';
END
$function$;
CREATE TRIGGER trg_invoices_immutable BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public._invoice_immutable();
CREATE TRIGGER trg_invoices_no_truncate BEFORE TRUNCATE ON public.invoices
  FOR EACH STATEMENT EXECUTE FUNCTION public._invoice_immutable();

-- 4. _issue_invoice --------------------------------------------------------------------------------------------------------------
-- Idempotent on the order (UNIQUE order_id: a second call returns the first invoice's id). Called by `_move_order` on a confirmation,
-- and by the backfill below with the order's own confirmation time. The VAT rate is the one the order was priced at: the configured
-- rate when it reproduces the order's VAT to the cent, and otherwise the rate the order's own amounts imply (the rate was edited
-- between checkout and confirmation).
CREATE OR REPLACE FUNCTION public._issue_invoice(p_order uuid, p_actor uuid, p_issued_at timestamptz DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o      public.orders%ROWTYPE;
  v_id     uuid;
  v_year   integer;
  v_seq    integer;
  v_rate   numeric;
  v_buyer  record;
  v_seller jsonb;
  v_lines  jsonb;
BEGIN
  SELECT i.id INTO v_id FROM public.invoices i WHERE i.order_id = p_order;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  SELECT * INTO v_o FROM public.orders o WHERE o.id = p_order;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_rate := public._cfg('vat_rate');
  IF abs(round(v_o.total - v_o.total / (1 + v_rate), 2) - v_o.vat_amount) > 0.01 AND v_o.subtotal > 0 THEN
    v_rate := least(round(v_o.vat_amount / v_o.subtotal, 4), 1);
  END IF;

  SELECT coalesce(nullif(btrim(bd.legal_name), ''),
                  CASE WHEN pr.account_type::text = 'agency' THEN nullif(btrim(ap.business_name), '') END,
                  nullif(btrim(pr.full_name), ''), 'Customer') AS name,
         bd.tin, bd.address
    INTO v_buyer
    FROM public.profiles pr
    LEFT JOIN public.billing_details bd ON bd.profile_id = pr.id
    LEFT JOIN public.agency_profiles ap ON ap.profile_id = pr.id
   WHERE pr.id = v_o.user_id;

  SELECT jsonb_build_object('legal_name', c.legal_name, 'tin', c.tin, 'address', c.address, 'email', c.email, 'phone', c.phone)
    INTO v_seller FROM public.company_profile c LIMIT 1;
  v_seller := coalesce(v_seller, jsonb_build_object('legal_name', 'Gezalink'));

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'kind', oi.product_kind::text, 'code', cp.code, 'name_en', cp.name_en, 'name_am', cp.name_am,
           'quantity', oi.quantity, 'unit_amount', oi.unit_amount::text, 'line_total', (oi.unit_amount * oi.quantity)::text,
           'listing_title', l.title, 'plan_en', pl.name_en, 'plan_am', pl.name_am, 'action', oi.meta ->> 'action')
         ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id), '[]'::jsonb)
    INTO v_lines
    FROM public.order_items oi
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
    LEFT JOIN public.listings l ON l.id = oi.target_listing_id
    LEFT JOIN public.plans pl ON pl.id = oi.target_plan_id
   WHERE oi.order_id = p_order;

  v_year := extract(year FROM p_issued_at AT TIME ZONE 'Africa/Addis_Ababa')::integer;
  INSERT INTO public.invoice_counters AS c (year, last_seq) VALUES (v_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_seq = c.last_seq + 1
  RETURNING c.last_seq INTO v_seq;

  INSERT INTO public.invoices (order_id, user_id, year, seq, number, issued_at, buyer_name, buyer_tin, buyer_address, seller, lines,
                               vat_rate, subtotal, vat_amount, total, currency)
  VALUES (p_order, v_o.user_id, v_year, v_seq, 'GZ-INV-' || v_year::text || '-' || lpad(v_seq::text, 6, '0'), p_issued_at,
          v_buyer.name, v_buyer.tin, v_buyer.address, v_seller, v_lines, v_rate, v_o.subtotal, v_o.vat_amount, v_o.total, v_o.currency)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('invoice_issued', 'invoice', v_id, p_actor, NULL,
          jsonb_build_object('order_id', p_order, 'number', 'GZ-INV-' || v_year::text || '-' || lpad(v_seq::text, 6, '0'), 'total', v_o.total::text),
          v_o.reference);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('invoice.render', jsonb_build_object('invoice_id', v_id, 'order_id', p_order));
  RETURN v_id;
END
$function$;

-- backfill: an order confirmed before this migration (a staging database; production has none, Stage 4 is not deployed there) gets
-- its invoice, in the order it was confirmed, dated when it was confirmed.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT o.id, o.confirmed_by, o.confirmed_at FROM public.orders o
            WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at IS NOT NULL
            ORDER BY o.confirmed_at, o.created_at LOOP
    PERFORM public._issue_invoice(r.id, r.confirmed_by, r.confirmed_at);
  END LOOP;
  UPDATE public.invoices i SET refunded_at = o.refunded_at FROM public.orders o
   WHERE o.id = i.order_id AND o.status = 'refunded' AND i.refunded_at IS NULL;
END
$$;

-- 5. _move_order -----------------------------------------------------------------------------------------------------------------
-- The S4.4 door, with two lines added: the invoice on a confirmation and `refunded_at` on a refund.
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
    -- S4.3: unspent stock goes back; what a listing already used stays used
    PERFORM public._revoke_order_entitlements(p_id, v_uid);
    -- S4.7: the invoice stays (its number is spent); it is marked so nobody reads it as money still held
    UPDATE public.invoices SET refunded_at = now() WHERE order_id = p_id AND refunded_at IS NULL;
  END IF;

  -- S4.3: the order's stock is minted here, in the transaction of the status move. A second confirm never gets this far
  -- (illegal_transition above), and UNIQUE (source_order_item_id, source_ordinal) makes a repeat a no-op row by row.
  IF p_to = 'confirmed' THEN
    PERFORM public._mint_order_entitlements(p_id, v_uid);
    -- S4.4: and the listing that was waiting for it gets its slot and goes to review
    PERFORM public._attach_order_listings(p_id, v_uid);
    -- S4.7: and the invoice, numbered in this same transaction, so a rolled-back confirmation leaves no gap in the sequence
    PERFORM public._issue_invoice(p_id, v_uid);
  END IF;

  -- S4.4: the buyer withdrew the order, so the listing that was waiting on it is a draft again
  IF p_to = 'cancelled' THEN
    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings l SET status = 'draft', updated_at = now()
     WHERE l.status = 'pending_payment' AND l.deleted_at IS NULL
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi
                     WHERE oi.order_id = p_id AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.order_items o2 JOIN public.orders od ON od.id = o2.order_id
                        WHERE o2.target_listing_id = l.id AND o2.product_kind = 'posting_fee' AND od.id <> p_id
                          AND od.status IN ('awaiting_payment', 'payment_submitted'));
    PERFORM set_config('gezalink.transition', '', true);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('order_' || p_to::text, 'order', p_id, v_uid, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reference', v_row.reference, 'user_id', v_row.user_id, 'reason_code', p_reason_code),
          p_note);

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object(
      'key', 'order.' || p_to::text, 'recipient_id', v_row.user_id, 'entity_id', p_id,
      'vars', jsonb_build_object('reference', v_row.reference, 'reason_code', p_reason_code)));
  END IF;
  RETURN true;
END
$function$;

-- 6. Staff reads ----------------------------------------------------------------------------------------------------------------------
-- The queue gains two columns (when the newest receipt arrived, and what the order buys), and `waiting_minutes` now counts from the
-- receipt, not from the day the order was opened: the service level Finance is held to is "since the buyer said they paid".
DROP FUNCTION public._finance_orders_queue(text, integer, integer);
CREATE FUNCTION public._finance_orders_queue(p_status text DEFAULT 'payment_submitted', p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   order_id uuid, reference text, status text, user_id uuid, user_name text, total text, currency text, created_at timestamptz,
   latest_receipt_id uuid, latest_receipt_flagged boolean, waiting_minutes integer, total_count bigint,
   submitted_at timestamptz, items_summary text)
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
           r.id AS rid, r.flagged_duplicate AS rflag, r.uploaded_at AS rat,
           (SELECT string_agg(cp.name_en || CASE WHEN oi.quantity > 1 THEN ' x' || oi.quantity ELSE '' END, ', ' ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id)
              FROM public.order_items oi
              JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
              JOIN public.catalog_products cp ON cp.id = cpr.product_id
             WHERE oi.order_id = o.id) AS osummary
      FROM public.orders o
      JOIN public.profiles pr ON pr.id = o.user_id
      LEFT JOIN LATERAL (
        SELECT pay.id AS pay_id FROM public.payments pay WHERE pay.order_id = o.id ORDER BY pay.created_at DESC LIMIT 1
      ) latest_pay ON true
      LEFT JOIN LATERAL (
        SELECT rec.id, rec.flagged_duplicate, rec.uploaded_at FROM public.payment_receipts rec
         WHERE rec.payment_id = latest_pay.pay_id ORDER BY rec.uploaded_at DESC LIMIT 1
      ) r ON true
     WHERE o.status::text = p_status
  )
  SELECT r.oid, r.oref, r.ostatus, r.ouser, r.oname, r.ototal, r.ocur, r.ocreated, r.rid, r.rflag,
         (EXTRACT(epoch FROM (now() - coalesce(r.rat, r.ocreated)))::integer / 60), count(*) OVER (),
         coalesce(r.rat, r.ocreated), r.osummary
    FROM rows r
   ORDER BY coalesce(r.rat, r.ocreated) ASC, r.ocreated ASC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

-- Every order, any status, searchable by reference or buyer name (the /admin/orders table).
CREATE OR REPLACE FUNCTION public._finance_orders_search(p_status text DEFAULT NULL, p_q text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   order_id uuid, reference text, status text, user_id uuid, user_name text, total text, currency text, created_at timestamptz,
   confirmed_at timestamptz, invoice_number text, items_summary text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_status IS NOT NULL AND p_status NOT IN ('awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'status';
  END IF;
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.user_id, pr.full_name, o.total::text, o.currency, o.created_at, o.confirmed_at, i.number,
         (SELECT string_agg(cp.name_en || CASE WHEN oi.quantity > 1 THEN ' x' || oi.quantity ELSE '' END, ', ' ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id)
            FROM public.order_items oi
            JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
            JOIN public.catalog_products cp ON cp.id = cpr.product_id
           WHERE oi.order_id = o.id),
         count(*) OVER ()
    FROM public.orders o
    JOIN public.profiles pr ON pr.id = o.user_id
    LEFT JOIN public.invoices i ON i.order_id = o.id
   WHERE (p_status IS NULL OR o.status::text = p_status)
     AND (v_q IS NULL OR o.reference ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR pr.full_name ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
   ORDER BY o.created_at DESC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

-- One order's payments and receipts, newest first: what Finance zooms into. The storage key is returned so the service can presign it
-- for a staff member (the private bucket has no public URL).
CREATE OR REPLACE FUNCTION public._finance_order_receipts(p_order uuid)
 RETURNS TABLE(
   payment_id uuid, payment_status text, amount text, payment_created_at timestamptz, receipt_id uuid, storage_key text, sha256 text,
   payer_name text, payer_bank text, paid_at timestamptz, bank_reference text, flagged_duplicate boolean, uploaded_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT pay.id, pay.status::text, pay.amount::text, pay.created_at, rec.id, rec.storage_key, rec.sha256, rec.payer_name, rec.payer_bank,
         rec.paid_at, rec.bank_reference, rec.flagged_duplicate, rec.uploaded_at
    FROM public.payments pay
    LEFT JOIN public.payment_receipts rec ON rec.payment_id = pay.id
   WHERE pay.order_id = p_order
   ORDER BY pay.created_at DESC, rec.uploaded_at DESC NULLS LAST;
END
$function$;

-- The other orders that carry a receipt file with the same hash as one of this order's (the duplicate warning).
CREATE OR REPLACE FUNCTION public._finance_receipt_duplicates(p_order uuid)
 RETURNS TABLE(order_id uuid, reference text, status text, user_name text, total text, uploaded_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT DISTINCT ON (o.id) o.id, o.reference, o.status::text, pr.full_name, o.total::text, rec.uploaded_at
    FROM public.payment_receipts mine
    JOIN public.payments mp ON mp.id = mine.payment_id AND mp.order_id = p_order
    JOIN public.payment_receipts rec ON rec.sha256 = mine.sha256
    JOIN public.payments pay ON pay.id = rec.payment_id AND pay.order_id <> p_order
    JOIN public.orders o ON o.id = pay.order_id
    JOIN public.profiles pr ON pr.id = o.user_id
   ORDER BY o.id, rec.uploaded_at DESC;
END
$function$;

-- A buyer's other orders (the "user history" on the detail page).
CREATE OR REPLACE FUNCTION public._finance_user_orders(p_user uuid, p_exclude uuid DEFAULT NULL, p_limit integer DEFAULT 10)
 RETURNS TABLE(order_id uuid, reference text, status text, total text, created_at timestamptz, invoice_number text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT o.id, o.reference, o.status::text, o.total::text, o.created_at, i.number
    FROM public.orders o LEFT JOIN public.invoices i ON i.order_id = o.id
   WHERE o.user_id = p_user AND (p_exclude IS NULL OR o.id <> p_exclude)
   ORDER BY o.created_at DESC
   LIMIT greatest(least(p_limit, 50), 1);
END
$function$;

-- What each line of an order is, in words: the product, the listing it is for and the plan (Finance cannot read a listing that is
-- still waiting for payment, so the console reads the title here).
CREATE OR REPLACE FUNCTION public._finance_order_lines(p_order uuid)
 RETURNS TABLE(item_id uuid, product_code text, product_name text, quantity integer, unit_amount text, listing_id uuid, listing_title text,
               plan_name text, action text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT oi.id, cp.code, cp.name_en, oi.quantity, oi.unit_amount::text, l.id, l.title, pl.name_en, oi.meta ->> 'action'
    FROM public.order_items oi
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
    LEFT JOIN public.listings l ON l.id = oi.target_listing_id
    LEFT JOIN public.plans pl ON pl.id = oi.target_plan_id
   WHERE oi.order_id = p_order
   ORDER BY oi.created_at, cp.sort_order, cp.code, oi.id;
END
$function$;

-- The invoices table of /admin/invoices.
CREATE OR REPLACE FUNCTION public._finance_invoices_search(
  p_q text DEFAULT NULL, p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   invoice_id uuid, number text, order_id uuid, reference text, user_id uuid, buyer_name text, buyer_tin text, subtotal text, vat_amount text,
   total text, issued_at timestamptz, refunded_at timestamptz, has_pdf boolean, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT i.id, i.number, i.order_id, o.reference, i.user_id, i.buyer_name, i.buyer_tin, i.subtotal::text, i.vat_amount::text, i.total::text,
         i.issued_at, i.refunded_at, (i.pdf_key_en IS NOT NULL AND i.pdf_key_am IS NOT NULL), count(*) OVER ()
    FROM public.invoices i JOIN public.orders o ON o.id = i.order_id
   WHERE (v_q IS NULL OR i.number ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR o.reference ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR i.buyer_name ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
          OR coalesce(i.buyer_tin, '') ILIKE '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
     AND (p_from IS NULL OR i.issued_at >= p_from) AND (p_to IS NULL OR i.issued_at < p_to)
   ORDER BY i.issued_at DESC, i.seq DESC
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

-- One invoice in full, for Finance (a buyer reads their own through row security).
CREATE OR REPLACE FUNCTION public._finance_invoice(p_invoice uuid)
 RETURNS TABLE(
   invoice_id uuid, number text, order_id uuid, reference text, user_id uuid, issued_at timestamptz, buyer_name text, buyer_tin text,
   buyer_address text, seller jsonb, lines jsonb, vat_rate numeric, subtotal text, vat_amount text, total text, currency text,
   pdf_key_en text, pdf_key_am text, pdf_rendered_at timestamptz, refunded_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT i.id, i.number, i.order_id, o.reference, i.user_id, i.issued_at, i.buyer_name, i.buyer_tin, i.buyer_address, i.seller, i.lines,
         i.vat_rate, i.subtotal::text, i.vat_amount::text, i.total::text, i.currency, i.pdf_key_en, i.pdf_key_am, i.pdf_rendered_at, i.refunded_at
    FROM public.invoices i JOIN public.orders o ON o.id = i.order_id
   WHERE i.id = p_invoice;
END
$function$;

-- 7. Revenue ---------------------------------------------------------------------------------------------------------------------------
-- Money is counted when Finance confirms it (`confirmed_at`), in Addis Ababa days. A line's amount is the VAT-inclusive price times
-- the quantity (VAT is extracted once on the order total, so there is no honest per-line VAT); the summary carries the exact
-- subtotal / VAT / total of the orders. `refunded_gross` is the part of `gross` whose order was later refunded.
CREATE OR REPLACE FUNCTION public._revenue_rows(p_from timestamptz, p_to timestamptz, p_bucket text DEFAULT 'month')
 RETURNS TABLE(bucket text, product_kind text, product_code text, product_name text, orders integer, units integer, gross text, refunded_gross text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  IF p_bucket NOT IN ('day', 'month', 'all') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'bucket';
  END IF;
  RETURN QUERY
  SELECT CASE p_bucket WHEN 'day' THEN to_char(o.confirmed_at AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY-MM-DD')
                       WHEN 'month' THEN to_char(o.confirmed_at AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY-MM')
                       ELSE 'all' END AS b,
         cp.kind::text, cp.code, cp.name_en,
         count(DISTINCT o.id)::integer, sum(oi.quantity)::integer,
         sum(oi.unit_amount * oi.quantity)::text,
         coalesce(sum(oi.unit_amount * oi.quantity) FILTER (WHERE o.status = 'refunded'), 0)::text
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.catalog_prices cpr ON cpr.id = oi.price_id
    JOIN public.catalog_products cp ON cp.id = cpr.product_id
   WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to
   GROUP BY 1, cp.kind, cp.code, cp.name_en
   ORDER BY 1, cp.kind, cp.code;
END
$function$;

CREATE OR REPLACE FUNCTION public._revenue_summary(p_from timestamptz, p_to timestamptz)
 RETURNS TABLE(
   confirmed_orders integer, subtotal text, vat_amount text, total text,
   refunded_orders integer, refunded_total text,
   awaiting_review_orders integer, awaiting_review_total text, awaiting_payment_orders integer, awaiting_payment_total text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT
    (SELECT count(*)::integer FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.subtotal), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.vat_amount), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status IN ('confirmed', 'refunded') AND o.confirmed_at >= p_from AND o.confirmed_at < p_to),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'refunded' AND o.refunded_at >= p_from AND o.refunded_at < p_to),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'refunded' AND o.refunded_at >= p_from AND o.refunded_at < p_to),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'payment_submitted'),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'payment_submitted'),
    (SELECT count(*)::integer FROM public.orders o WHERE o.status = 'awaiting_payment'),
    (SELECT coalesce(sum(o.total), 0)::text FROM public.orders o WHERE o.status = 'awaiting_payment');
END
$function$;

-- 8. Row security and grants ----------------------------------------------------------------------------------------------------------
ALTER TABLE public.company_profile   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_details   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_counters  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices          ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.company_profile, public.billing_details, public.invoice_counters, public.invoices TO service_role;

-- the seller: Admin and Finance read it, Admin edits it; there is only ever the one row, so no INSERT and no DELETE
GRANT SELECT ON public.company_profile TO authenticated;
GRANT UPDATE (legal_name, tin, address, email, phone) ON public.company_profile TO authenticated;
CREATE POLICY company_profile_select ON public.company_profile FOR SELECT TO authenticated
  USING (public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY company_profile_update ON public.company_profile FOR UPDATE TO authenticated
  USING (public._actor_role_in(ARRAY['admin'], true)) WITH CHECK (public._actor_role_in(ARRAY['admin'], true));

-- the buyer's details: their own row, nobody else's (Finance reads the copy on the invoice)
GRANT SELECT ON public.billing_details TO authenticated;
GRANT INSERT (profile_id, legal_name, tin, address) ON public.billing_details TO authenticated;
GRANT UPDATE (legal_name, tin, address) ON public.billing_details TO authenticated;
CREATE POLICY billing_details_select_own ON public.billing_details FOR SELECT TO authenticated USING (profile_id = auth.uid());
CREATE POLICY billing_details_insert_own ON public.billing_details FOR INSERT TO authenticated WITH CHECK (profile_id = auth.uid());
CREATE POLICY billing_details_update_own ON public.billing_details FOR UPDATE TO authenticated
  USING (profile_id = auth.uid()) WITH CHECK (profile_id = auth.uid());

-- invoices: a buyer reads their own; no application role writes one (the door is `_issue_invoice`); the counter is not readable at all
GRANT SELECT ON public.invoices TO authenticated;
CREATE POLICY invoices_select_own ON public.invoices FOR SELECT TO authenticated USING (user_id = auth.uid());

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._finance_orders_queue(text, integer, integer)',
    'public._finance_orders_search(text, text, integer, integer)',
    'public._finance_order_receipts(uuid)',
    'public._finance_order_lines(uuid)',
    'public._finance_receipt_duplicates(uuid)',
    'public._finance_user_orders(uuid, uuid, integer)',
    'public._finance_invoices_search(text, timestamptz, timestamptz, integer, integer)',
    'public._finance_invoice(uuid)',
    'public._revenue_rows(timestamptz, timestamptz, text)',
    'public._revenue_summary(timestamptz, timestamptz)',
    'public._move_order(uuid, public."OrderStatus", text, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- internal: only the door and the worker call these
  EXECUTE 'REVOKE ALL ON FUNCTION public._issue_invoice(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public._issue_invoice(uuid, uuid, timestamptz) TO service_role';
  EXECUTE 'REVOKE ALL ON FUNCTION public._invoice_immutable() FROM PUBLIC, anon, authenticated';
END
$$;
