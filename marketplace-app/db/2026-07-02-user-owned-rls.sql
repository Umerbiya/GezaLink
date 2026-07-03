-- KirayLink mobile — enable client access to user-owned tables.
-- Additive & idempotent. Scopes rows to the signed-in user via auth.uid().
-- Applied 2026-07-02 against the shared Supabase project (axsprpztosatvolqnyvm).
--
-- NOTE: saved_searches matches prisma/schema.prisma (model SavedSearch, no FKs),
-- created by hand because the model was added to the schema but never migrated to
-- this database. If you later run Prisma migrations, reconcile this table as
-- already-applied to avoid "relation already exists".

-- 1. Missing table (mirrors the Prisma SavedSearch model) -------------------
create table if not exists public.saved_searches (
  id               uuid primary key default gen_random_uuid(),
  profile_id       uuid not null,
  name             text not null,
  filters          jsonb not null,
  last_notified_at timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists saved_searches_profile_id_idx on public.saved_searches (profile_id);

-- 2. Row Level Security ------------------------------------------------------
alter table public.saved_searches enable row level security;
alter table public.user_favorites enable row level security;

-- 3. Grants for the PostgREST "authenticated" role ---------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.saved_searches to authenticated;
grant select, insert, delete on public.user_favorites to authenticated;

-- 4. Per-user policies -------------------------------------------------------
drop policy if exists "own saved searches" on public.saved_searches;
create policy "own saved searches" on public.saved_searches
  for all to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists "own favorites" on public.user_favorites;
create policy "own favorites" on public.user_favorites
  for all to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());
