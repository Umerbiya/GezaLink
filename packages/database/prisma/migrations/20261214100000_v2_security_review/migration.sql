-- v2 S7.1: security review fixes (docs/nov_30/security_review.md).
--
-- 1. The money tables keep no UPDATE / DELETE / TRUNCATE grant for any application role. `authenticated` never had one (its
--    writes are INSERTs under row security, or the SQL doors); `service_role`, the role every pooled connection starts as and
--    the one the crons and jobs run under, still held the blanket grant of the S4.x migrations. Every state change on these
--    tables is a SECURITY DEFINER door, which runs as the table owner and does not need the grant. The one direct write a
--    process makes is the invoice PDF job (`apps/api/src/jobs/render-invoice.ts`), which sets the three PDF columns; it keeps a
--    column grant for exactly those (and `trg_invoices_immutable` still refuses any other column).
--    INSERT is kept: the test fixtures build rows as `service_role`, and an INSERT cannot rewrite an amount that exists.
--
-- 2. `report_listing` (finding F4): the permission matrix gives `listing.report` to a seeker only ("not the lister of this
--    listing"), a suspended account writes nothing, and a report is about a listing a person can see. The function accepted
--    any caller, the listing's own lister, staff and any listing that was not soft-deleted (a draft, a removed listing: an
--    existence oracle for ids). A guest keeps reporting (the portal's documented choice, rate limited by IP); the error codes
--    are the ones the clients already map (`not_found`, `forbidden`, `account_suspended`).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Grants
-- ---------------------------------------------------------------------------------------------------------------------

REVOKE UPDATE, DELETE, TRUNCATE ON
  public.orders,
  public.order_items,
  public.payments,
  public.payment_receipts,
  public.invoices,
  public.invoice_counters,
  public.entitlements,
  public.entitlement_ledger,
  public.subscriptions,
  public.subscription_payments,
  public.listing_boosts,
  public.catalog_prices,
  public.contact_reveals
FROM service_role, authenticated, anon, PUBLIC;

GRANT UPDATE (pdf_key_en, pdf_key_am, pdf_rendered_at) ON public.invoices TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. report_listing
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.report_listing(p_listing_id uuid, p_reasons text[], p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_note  text := nullif(trim(coalesce(p_note, '')), '');
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_role  text;
  v_status text;
  v_id    uuid;
begin
  -- only a listing the public can see: a draft, a pending or a removed listing answers exactly like an id that does not exist
  select l.owner_id into v_owner
  from public.listings l
  where l.id = p_listing_id and public.listing_is_discoverable(l.status, l.deleted_at);
  if not found then
    raise exception 'not_found';
  end if;

  if v_uid is not null then
    select a.role, a.status into v_role, v_status from public.current_actor() a;
    if v_status is distinct from 'active' then
      raise exception 'account_suspended';
    end if;
    -- the seeker cell of listing.report: a user, not the listing's lister (staff take listings down, they do not report them)
    if v_role is distinct from 'user' or v_owner = v_uid then
      raise exception 'forbidden';
    end if;
  end if;

  if (p_reasons is null or array_length(p_reasons, 1) is null) and v_note is null then
    raise exception 'empty_report';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reasons, note)
  values (p_listing_id, v_uid, coalesce(p_reasons, '{}'), v_note)
  returning id into v_id;

  return v_id;
end;
$function$;
