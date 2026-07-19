-- ---------------------------------------------------------------------------
-- Delete / Archive listing (pr-broker Part 13 permission matrix: all tiers may
-- "Delete / Archive listing"). Soft-delete via deleted_at so it drops out of
-- list_broker_listings (which filters deleted_at is null) and off the
-- marketplace. Admin-suspended listings (status = closed) can't be self-removed.
-- ---------------------------------------------------------------------------
create or replace function public.delete_broker_listing(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_active int;
begin
  -- Guard: never delete a listing that still has a live deal in progress, or the
  -- broker could orphan a commission mid-flight.
  select count(*) into v_active
    from public.listing_transactions t
   where t.listing_id = p_id
     and t.verification_status in ('pending_financial_verification', 'verified');
  if v_active > 0 then
    raise exception 'listing_has_active_deal' using errcode = 'P0003';
  end if;

  update public.listings
     set deleted_at = now(), is_public = false, updated_at = now()
   where id = p_id and local_broker_id = b and deleted_at is null
     and status <> 'closed';  -- admin-suspended listings can't be self-removed
  if not found then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object('id', p_id, 'deleted', true);
end $$;
grant execute on function public.delete_broker_listing(uuid) to authenticated;
