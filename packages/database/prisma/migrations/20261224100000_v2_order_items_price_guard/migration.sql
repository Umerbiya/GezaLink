-- dec-13 R6.1 (finding AUD-019, security review S7.1 item A1): the database refuses an order line that is not the catalog price.
--
-- Until now `authenticated` could INSERT `order_items` with any `unit_amount`: row security checks only that the order is the
-- buyer's own and `awaiting_payment`. The service prices every line through `quote()`, but nothing below the service checked it.
-- Finance confirms against the order total, so a forged total would have been the only thing standing in the way of a cheap
-- purchase once billing is switched on (`system_configuration.billing_enforce`).
--
-- The rule, for EVERY writer (the service, `authenticated`, `service_role`, a superuser; a trigger has no role exception):
--   1. `quantity > 0`;
--   2. `price_id` names a `catalog_prices` row, and `product_kind` is the kind of that row's product
--      (`order_items` has no `product_id` column: the product is reached through the price, so the kind is the column that can
--      disagree with it);
--   3. `unit_amount` equals that price's `amount` (ETB, VAT-inclusive, exactly as `quote()` writes it);
--   4. that price was the one IN FORCE at the order's `created_at`: it had started by then, and no later version had started
--      by then either ("the price at T is the newest version not after T", the rule of `catalog.ts`);
--   5. the order's `created_at` is recent (not in the future, not older than ten minutes at the moment of the insert).
--      `authenticated` holds an INSERT grant on `orders.created_at`, so without this rule a buyer could back-date an order to
--      before a price rise and buy at the old price, which would make rule 4 a formality. A real checkout inserts the order and
--      its lines in one transaction, so it is always inside the window.
-- Anything else raises `price_mismatch` (P0001, the usual code shape; the failing rule is in DETAIL, which no client reads).
--
-- SECURITY DEFINER: the function reads `orders` and `catalog_prices` as the table owner, so it sees the order and the whole price
-- history whatever the caller's row security shows. It writes nothing.

CREATE OR REPLACE FUNCTION public.fn_order_items_price_matches()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_created timestamptz;
  v_product uuid;
  v_amount  numeric;
  v_from    timestamptz;
  v_kind    "CatalogProductKind";
BEGIN
  IF NEW.quantity IS NULL OR NEW.quantity <= 0 THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'quantity must be positive';
  END IF;

  SELECT o.created_at INTO v_created FROM public.orders o WHERE o.id = NEW.order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'the order does not exist';
  END IF;

  SELECT p.product_id, p.amount, p.effective_from, cp.kind
    INTO v_product, v_amount, v_from, v_kind
    FROM public.catalog_prices p
    JOIN public.catalog_products cp ON cp.id = p.product_id
   WHERE p.id = NEW.price_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'the price does not exist';
  END IF;

  IF v_kind IS DISTINCT FROM NEW.product_kind THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'product_kind is not the kind of the price''s product';
  END IF;
  IF v_amount IS DISTINCT FROM NEW.unit_amount THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'unit_amount is not the price''s amount';
  END IF;

  IF v_from > v_created THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'the price had not started at the order''s created_at';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_prices n
              WHERE n.product_id = v_product AND n.effective_from > v_from AND n.effective_from <= v_created) THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'a later price version was in force at the order''s created_at';
  END IF;

  IF v_created > now() OR v_created < now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'price_mismatch' USING ERRCODE = 'P0001', DETAIL = 'the order''s created_at is not recent';
  END IF;

  RETURN NEW;
END
$function$;

COMMENT ON FUNCTION public.fn_order_items_price_matches() IS
  'dec-13 R6.1 / S7.1 A1: BEFORE INSERT guard on order_items. quantity > 0; price_id exists and product_kind is its product''s kind; unit_amount = the price''s amount; that price was in force at the order''s created_at, which must be recent. Otherwise price_mismatch.';

-- Not callable as a function by anyone (a trigger function needs no EXECUTE grant to fire).
REVOKE ALL ON FUNCTION public.fn_order_items_price_matches() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_order_items_price_matches ON public.order_items;
CREATE TRIGGER trg_order_items_price_matches BEFORE INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.fn_order_items_price_matches();
