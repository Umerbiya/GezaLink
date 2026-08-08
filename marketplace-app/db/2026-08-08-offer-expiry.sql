-- Gezalink mobile: offer expiry / owner-non-response TTL (P2 — lifecycle guard).
--
-- Nothing reaped stale negotiations: an offer could sit in `awaiting_owner` /
-- `awaiting_tenant` forever. The advisor SLA queue only chases high-value
-- (advisor-assigned) offers, so owner-direct offers had no backstop at all.
--
-- The reaping itself runs as a portal cron (apps/portal/src/app/api/cron/
-- offer-expiry, logic in packages/api/src/cron/offer-expiry.ts) using Prisma —
-- the same trusted server-side pattern every other cron uses to write mobile-owned
-- tables. This file adds only the schema-level bits that cron depends on:
--
--   1. OfferStatus += `expired` — a terminal state for "the clock ran out",
--      deliberately distinct from `declined`/`withdrawn` (no one rejected terms).
--      Only `awaiting_*` offers ever expire, and those never reserve the listing
--      (reservation happens on accept), so there is no listing status to reopen —
--      the listing was and stays `active`.
--   2. offers.reminder_sent_at — one-shot idempotency for the pre-expiry reminder.
--      The cron re-arms a reminder only when none has been sent since the last
--      activity (reminder_sent_at IS NULL OR < updated_at), so a fresh counter
--      re-enables it with no RPC change. The cron sets this column via raw SQL so
--      it does NOT bump updated_at (which would reset the idle / expiry clock).
--
-- No offer_events row is logged for an expiry: offer_events models *party* actions
-- (actor_id / actor_role are NOT NULL and enum-bounded to tenant/owner), and a
-- system TTL sweep has no party actor — forcing a fake one would corrupt the audit
-- trail. The terminal status + updated_at on the offer row is the durable record.
--
-- Mirrored (schema half) in Prisma migration 20260808150000_offer_expiry.
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

-- The new enum value must be committed before anything USES it (Postgres forbids
-- using a value in the same transaction that adds it). The cron references it only
-- at runtime, so adding it here in autocommit is sufficient.
alter type public."OfferStatus" add value if not exists 'expired';

begin;

-- One-shot reminder marker. Null = never reminded (or re-armed by later activity,
-- detected as reminder_sent_at < updated_at). Set by the cron via raw UPDATE so it
-- never touches updated_at.
alter table public.offers add column if not exists reminder_sent_at timestamptz;

commit;
