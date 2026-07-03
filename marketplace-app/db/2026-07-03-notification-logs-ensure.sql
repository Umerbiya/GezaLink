-- Ensure the notification_logs delivery-audit table exists so the send-sms-hook can record every
-- OTP SMS attempt (cost tracking + failure debugging, project.md §4.6).
--
-- notification_logs is normally owned by the Prisma schema (model NotificationLog). This guard is
-- idempotent and safe to run on the shared Supabase project even mid-drift (A6): it creates the
-- enums + table only if missing, and otherwise no-ops. The hook writes as service_role, which
-- bypasses RLS — no anon/authenticated grant is added, so delivery logs (incl. recipient numbers)
-- stay admin-only via the existing portal RLS policies.
begin;

do $$ begin
  create type "NotificationChannel" as enum ('sms', 'telegram', 'whatsapp', 'in_app');
exception when duplicate_object then null; end $$;

do $$ begin
  create type "NotificationStatus" as enum ('queued', 'sent', 'delivered', 'failed');
exception when duplicate_object then null; end $$;

create table if not exists public.notification_logs (
  "id"                  uuid not null default gen_random_uuid(),
  "channel"             "NotificationChannel" not null,
  "status"              "NotificationStatus" not null default 'queued',
  "recipient"           text not null,
  "template"            text not null,
  "payload"             jsonb not null,
  "entity_type"         text,
  "entity_id"           uuid,
  "provider_message_id" text,
  "sent_at"             timestamptz(6),
  "delivered_at"        timestamptz(6),
  "failed_at"           timestamptz(6),
  "failure_reason"      text,
  "retry_count"         integer not null default 0,
  "alert_sent"          boolean not null default false,
  "created_at"          timestamptz(6) not null default current_timestamp,
  constraint "notification_logs_pkey" primary key ("id")
);

create index if not exists "notification_logs_status_channel_idx" on public.notification_logs ("status", "channel");
create index if not exists "notification_logs_recipient_idx"      on public.notification_logs ("recipient");
create index if not exists "notification_logs_created_at_idx"     on public.notification_logs ("created_at");

-- Keep the audit log unreadable to anon/authenticated (only admins via existing policies, and
-- service_role which bypasses RLS). Enabling RLS is idempotent if it is already on.
alter table public.notification_logs enable row level security;

commit;

-- Cost/debug queries:
--   select date_trunc('day', created_at) d, count(*) filter (where status='sent') sent,
--          count(*) filter (where status='failed') failed
--     from public.notification_logs where channel='sms' and template='auth_otp' group by 1 order by 1 desc;
--   select recipient, failure_reason, created_at from public.notification_logs
--     where channel='sms' and status='failed' order by created_at desc limit 50;
