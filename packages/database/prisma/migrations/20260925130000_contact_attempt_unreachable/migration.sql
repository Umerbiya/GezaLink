-- Phase 2 of docs/callcenter/sep_25_implementationplan.md, scope item 3:
-- "Mark unreachable" needs a real value distinct from the cron's `expired` sweep.
--
-- Two additive enum values, both used only by code OUTSIDE this migration (never
-- in the same transaction as their own ADD VALUE — Postgres forbids that), so
-- there is nothing to reorder here:
--   * ContactAttemptStatus.unreachable — the new terminal state an agent sets
--     explicitly, with a required note, when a dial goes nowhere and the window
--     is given up on. Distinct from `expired`, which is a silent cron sweep of a
--     row nobody ever tried.
--   * AuditAction.contact_attempt_marked_unreachable — contact_attempts carries
--     no note column for this transition (mirrors converted_at/converted_by_id's
--     own pattern of using the row's own columns where the fact is structural,
--     and the audit log where it is prose), so the required note lives on the
--     audit row markContactAttemptUnreachable() writes in
--     packages/api/src/contact-attempts.ts.
ALTER TYPE "public"."ContactAttemptStatus" ADD VALUE IF NOT EXISTS 'unreachable';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'contact_attempt_marked_unreachable';
