-- Phase 3.3 — showing-confirmation OTP handshake (§4.3).
--
-- Adds a tamper-resistant proof-of-showing to public.showing_requests. A 6-digit code is
-- minted when a showing is dispatched (packages/api/src/showings.ts:dispatchShowing) and
-- delivered to the client over SMS + surfaced in the mobile app. At the physical visit the
-- client reads the code and the agent enters it in the portal (verifyShowingCode); a match
-- sets client_confirmed=true and stamps code_verified_at. This replaces the booleans-only
-- client toggle an admin could flip without the client ever showing up.
-- Idempotent; safe to run directly or via `prisma migrate deploy` after the §0.2 baseline.

ALTER TABLE public.showing_requests
  ADD COLUMN IF NOT EXISTS verification_code varchar(6),
  ADD COLUMN IF NOT EXISTS code_generated_at timestamptz,
  ADD COLUMN IF NOT EXISTS code_verified_at  timestamptz;
