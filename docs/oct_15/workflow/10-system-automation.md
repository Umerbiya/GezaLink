# System / Automation (no human actor)

## 1. What this is

Work that runs without a person. Several matrix rows are **system-only** and deny every principal: `requirement.fulfill` (written by finance verification) and `requirement.expire` (written by cron). Both go through `_transition_requirement` like any other writer.

## 2. How it runs

`apps/scheduler` (`@Gezalink/scheduler`, a dependency-free `node-cron` process) POSTs `apps/api`'s `/internal/cron/:job` and `/internal/jobs/drain`. Each job takes a Postgres **advisory lock** pinned to one session (`prisma.$transaction`), so overlapping runs are impossible. The scheduler must be started after `apps/api` (`pnpm dev:scheduler`). The legacy `apps/portal/src/app/api/cron/*` routes call the same functions behind `x-cron-secret`.

Schedule (`apps/scheduler/src/schedule.ts`):

| When | Job | What it does | Who it affects |
|---|---|---|---|
| every 5 min | `inquiry-expiry` | open dial-tap inquiries past `expires_at` → `expired` (handled by system) | Intake |
| every 5 min | jobs **drain** | drains the queued background-job table | all |
| every 15 min | `showing-reminder` | push reminder for showings starting within the hour | Customer, executor |
| every 15 min | `notifications` | retries failed notification deliveries (SMS, Telegram, WhatsApp, push, email) | all |
| hourly :00 | `offer-expiry` | ghost ladder: SMS reminder at 12 h idle → `ghost_at` at 48 h → expire after 3 logged calls or 5 days in ghost | Advisor, Intake, Customer, Owner/Broker |
| hourly :00 | `requirement-expiry` | `active`/`paused` idle 60 days with no open offer/showing → `expired`; `new`/`qualifying` untouched 14 days → `expired`; one `requirement_expiring` warning to the advisor in the last 7 days | Advisor, Customer |
| hourly :00 | `boost-expiry` | flips `is_boosted = false` when a boost runs out | Owner, Broker |
| hourly :15 | `fomo-closeout` | finds listings whose FOMO period has expired and updates them | Owner |
| hourly :30 | `notify-saved-searches` | counts new matching listings since last alert, writes in-app + push | Tenant |
| hourly :45 | `reserve-expiry` | a reserved single-unit listing whose 72 h deadline passed with no deal reopens; backup queue revives | Owner, Customer, SubCity Admin |
| daily 02:00 | `listing-lifecycle` | 30/60-day renewal rule: demote and expire listings not renewed | Owner, Broker |
| daily 03:00 | `lease-renewal` | notifies tenant and SubCity Admin when `renewal_due_at` is reached | Tenant, SubCity Admin |
| daily 05:00 | `media-reconcile` | finds DB rows whose stored object is missing, reports them (never deletes) | Super Admin |

The defaults (`requirement_expiry_days = 60`, `intake_abandon_days = 14`, `contact_attempt_ttl_hours`, `intake_sla_minutes = 1440`) come from `system_configuration`.

## 3. Derived values (never stored)

- **Intake SLA state** = `created_at` + `intake_sla_minutes` within working hours. No "breached" flag is written.
- **Ghost** is `ghost_at IS NOT NULL` on a `submitted`/`countered` offer, not a status.

## 4. Event-driven system actions

| Trigger | System action |
|---|---|
| Finance verifies a deal | `materializeVerifiedTransaction`: ledger entries, invoice, payout requests; `fulfillRequirementForDeal` → requirement `fulfilled` with terminal cascade |
| Requirement reaches a terminal state | `_requirement_terminal_cascade`: open offers → `withdrawn(requirement_closed)`; other accepted offers → `fell_through` (listing reopens, backup queue revived); unstarted showings → `cancelled(requirement_closed)` with slot release; follow-ups → `cancelled`; notifications |
| First tenant signature on an Agreement | takes the 72 h hard reserve on the listing |
| Agreement `filled` | writes `contact_exchanged` (anti-leakage ends) |
| Requirement reassigned | open follow-ups move to the new advisor, who is notified |
| Initial advisor needed | `resolve_requirement_advisor`: continuity → sub-city → city → platform, lowest live load, then random |
| Tier change / block / revoke | audit row, notification, revocation deny-list entry (revoked) |

## 5. Failure modes worth knowing

- Without `tsx --conditions=react-server`, `apps/api` cron routes return a generic 500 (the `server-only` package throws). Do not drop that flag.
- `UPSTASH_REDIS_REST_*` absent in production makes `markRevoked()` throw rather than silently degrade; `REDIS_URL` absent silently disables rate limiting.
- The one `pg_cron` job was unscheduled against production on 2026-09-30; `cron.job` is empty.

## 6. Source of truth

`apps/scheduler/src/schedule.ts`, `apps/api/src/routes/internal/index.ts`, `packages/api/src/cron/*`, `finance.ts` (`materializeVerifiedTransaction`), SQL `_requirement_terminal_cascade`, `_expire_stale_requirements`, `resolve_requirement_advisor`.
