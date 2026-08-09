-- Gezalink mobile: realtime for the offer negotiation thread.
--
-- The offer detail screens (marketplace tenant + partner broker) previously only
-- refreshed on focus / after an action, so an open thread went stale while the
-- counterparty countered/accepted. This adds Supabase Realtime so an open thread
-- updates live.
--
-- Realtime "postgres_changes" delivers a row to a subscriber only if that subscriber
-- can SELECT it under RLS. offers/offer_events have RLS enabled but NO policies (all
-- reads go through the SECURITY DEFINER RPCs), and the `authenticated` role has no
-- table SELECT grant — so realtime would deliver nothing. This migration:
--   1. GRANTs SELECT on both tables to `authenticated` (RLS still gates the rows).
--   2. Adds a participant-scoped SELECT policy on each, mirroring get_offer_thread's
--      authorization exactly (viewer is the tenant, OR the resolved non-tenant party
--      coalesce(local_broker_id, owner_id) for the offer's listing). This exposes no
--      more than get_offer_thread already returns to the two parties — and only their
--      own threads, never anyone else's.
--   3. Adds both tables to the `supabase_realtime` publication.
--
-- The clients treat realtime purely as a "something changed" signal and always
-- refetch through get_offer_thread (the SECURITY DEFINER RPC stays the source of
-- truth); the direct SELECT grant is only what Realtime needs to deliver the event.
--
-- Function/policy/grant + publication only — no schema/enum change, so no Prisma
-- migration. Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- 1. Table SELECT for the authenticated role (RLS below restricts to own threads).
grant select on public.offers        to authenticated;
grant select on public.offer_events  to authenticated;

-- 2. Participant-scoped read policies (same resolution as get_offer_thread).
drop policy if exists offers_participant_select on public.offers;
create policy offers_participant_select on public.offers
  for select to authenticated
  using (
    tenant_id = auth.uid()
    or auth.uid() = (
      select coalesce(l.local_broker_id, l.owner_id)
      from public.listings l
      where l.id = offers.listing_id
    )
  );

drop policy if exists offer_events_participant_select on public.offer_events;
create policy offer_events_participant_select on public.offer_events
  for select to authenticated
  using (
    exists (
      select 1
      from public.offers o
      join public.listings l on l.id = o.listing_id
      where o.id = offer_events.offer_id
        and (
          o.tenant_id = auth.uid()
          or auth.uid() = coalesce(l.local_broker_id, l.owner_id)
        )
    )
  );

commit;

-- 3. Add both tables to the realtime publication (idempotent — skip if already a member).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offers'
  ) then
    alter publication supabase_realtime add table public.offers;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offer_events'
  ) then
    alter publication supabase_realtime add table public.offer_events;
  end if;
end $$;
