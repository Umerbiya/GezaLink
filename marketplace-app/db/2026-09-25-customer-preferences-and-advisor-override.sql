-- Gezalink: customer preferences + advisor-override audit actions (call-center Phase 3).
--
-- Phase 3 of docs/callcenter/sep_25_implementationplan.md, scope items 1, 2 and 4.
-- Mirrors Prisma migration 20260925140000_customer_preferences_and_advisor_override.
-- APPLY to the shared Supabase project any time — the new type and columns are
-- additive, and the new enum values are used only by portal code outside this
-- transaction.
--
-- WHAT THIS IS FOR. preferred_channel/preferred_language are stable facts about
-- the customer captured once in the call-center intake workspace and read
-- everywhere their case is worked — see the CREATE TYPE/ALTER TABLE comments in
-- the Prisma migration for the full reasoning. The three audit actions back
-- updateCustomerPreferences(), convertInteractionToFindMeBrief() and
-- reassignLeadAdvisor() in packages/api/src.
--
-- WHY MIRRORED AT ALL, given mobile never reads or writes any of this. Parity,
-- the same call every prior enum-widening file in this tree has made (most
-- recently 2026-09-25-contact-attempt-unreachable.sql): this db/ tree is the
-- record of the live type's shape, and a value or column present in Prisma but
-- absent here would make the next reader of either tree believe they disagree.
--
-- ADDITIVE, idempotent, no backfill, no table/function/policy/RPC change.
do $$ begin
  if not exists (select 1 from pg_type where typname = 'PreferredLanguage') then
    create type public."PreferredLanguage" as enum ('en', 'am');
  end if;
end $$;

alter table public.customer_identities
  add column if not exists "preferred_channel" public."CustomerContactChannel",
  add column if not exists "preferred_language" public."PreferredLanguage";

alter type public."AuditAction" add value if not exists 'customer_preferences_updated';
alter type public."AuditAction" add value if not exists 'property_request_created_from_interaction';
alter type public."AuditAction" add value if not exists 'lead_advisor_reassigned';
