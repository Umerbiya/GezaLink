-- Phase 2 of docs/advisor/sep_25_implementationplan.md — the advisor case
-- workspace. The advisor's own read/write access to a case they own is a
-- pure application-layer change (ensureCaseAccess in
-- packages/api/src/advisor-ownership.ts) and needs no schema change on its
-- own. The one new fact this phase needs recorded is the qualification
-- AMENDMENT path (§2.3): unlike qualifyLead(), which always re-stamps
-- qualified_by_id/qualified_at, amendLeadQualification() (contact-attempts.ts)
-- never touches that provenance and instead writes one of these per edit.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'lead_qualification_amended';
