-- Phase 7 of docs/callcenter/sep_25_implementationplan.md — call center
-- settings, working-hours field.
--
-- Team-level, not per-user (Profile.notification_prefs already covers the
-- per-user case, and stays the answer for agents' own notification prefs —
-- §8.2 0.6). Display-only: nothing reads this column to gate intake or SLA
-- math yet, so it is safely nullable with no behavioural effect until the
-- settings screen writes to it.
ALTER TABLE "public"."system_configuration"
ADD COLUMN "call_center_working_hours" JSONB;
