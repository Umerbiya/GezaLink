# Phase 6 findings — Edge Functions → API

**Status:** Phase 6 complete for everything that has a portal-side or dead-code
disposition. Two of six functions cannot be deleted yet — see §3.
**Run:** 2026-09-29, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §9.

No gate script — like Phase 5, this phase has no dedicated `verify-phaseN.sh`
(none was specified in the plan). Verified via `pnpm test` / `pnpm type-check`
across the workspace and by tracing every call site by hand (§2, §3).

---

## 0. Summary

| Function | Plan's disposition | What actually happened |
|---|---|---|
| `send-sms-hook` | Delete | **Kept live on Supabase.** Absorbed by Better Auth for the *portal*, but `marketplace-app` still signs in via `supabase.auth.signInWithOtp({ phone })` directly — deleting it now breaks mobile phone login before Phase 8 moves that transport. `normalizeMsisdn`/`isSmsEthiopiaDelivered` ported to `@Gezalink/core-sdk` with their tests (§4); a real behavior gap in the Phase 2 port fixed alongside (§5, §6). |
| `presign-video-upload` | → `/v1/media/*` | Already done in Phase 4. Nothing new here; still live on Supabase too, for the same mobile-transport reason. |
| `notify-offer` | → internal call via `job_outbox` | **Portal's caller** (`packages/api/src/public/offers.ts`) ported to an in-process Prisma call, no `job_outbox` (§7). Mobile's direct Edge Function calls (`marketplace-app`, `partner-app`) are untouched — Phase 8. |
| `index-listing-search` | → trigger enqueues `job_outbox` | **Deleted, not ported.** No trigger fires it on live, and the column it writes doesn't exist on the live database at all (§1). Pure dead code, twice over. |
| `mirror-listing-media` | Delete | Deleted. Confirmed zero call sites — even the doc that describes it (`r2-migration-runbook.md`) is stale (§2). |
| *(unlisted)* `notify-showing-started` | *(not in the plan's table)* | **A sixth Edge Function the plan never counted.** `partner-app` calls it directly; no portal caller exists. Ported ahead of Phase 8 as `POST /v1/showings/:id/notify-started`, same reasoning Phase 4 used for `presign-video-upload` (§3). |

Two corrections outrank the rest: **one target function/column combination in the
plan's disposition table has never existed on the live database** (§1), and **the
plan's own count of "5 Edge Functions" is wrong** (§3) — the same undercount class
Phase 3 findings §1 already hit once, for RPCs (49 vs. the real 84).

---

## 1. `index-listing-search` is dead twice over — no trigger, no column

The plan's §9 disposition says: "trigger enqueues `kind='search_index'`;
scheduler drains." Checking what's actually live:

- **No trigger fires it.** `infra/postgres/extracted/triggers.sql` lists every
  non-internal trigger on every `public` table (the extraction query joins on
  the *table's* namespace, not the function's, so a Supabase Studio "Database
  Webhook" trigger — which lives on `public.listings` calling
  `supabase_functions.http_request()` — would appear here too). There are seven
  triggers total, none on `listings` for search indexing.
- **The column it writes doesn't exist.** The function does
  `UPDATE listings SET search_vector_tokens = …`. `search_vector_tokens` does
  not appear anywhere in `infra/postgres/extracted/live-schema.sql`, anywhere in
  `packages/database/prisma/schema.prisma`, or in any SQL file under
  `marketplace-app/db/` or `partner-app/db/`. Even if the (nonexistent) trigger
  fired, every invocation would fail with `column "search_vector_tokens" does
  not exist`.
- **Nothing reads it either.** The portal's actual search
  (`packages/api/src/public/search.ts`, `searchListings` / `searchAutocomplete`)
  filters with plain Prisma `contains`/`insensitive` on `title`, `description`,
  `sub_city.name` and `sub_city.city.name` — it has never touched
  `search_vector_tokens`. One comment at `search.ts:521` ("Search listings using
  search_vector_tokens fallback to ILIKE") is stale; the code below it is pure
  ILIKE and always has been, per the code itself. Grepping the mobile apps'
  service layers and SQL for `search_vector_tokens` also turns up nothing.

This is the fourth instance of the exact failure mode Phase 0/1 named: a
migration file or Edge Function describing infrastructure that was never
actually wired up in production (`recently_viewed`, the `listing_media`
`net.http_post` trigger, the `showing-reminder-15min` job's dead URL, and now
this). The fix here is simpler than porting a queue consumer for a feature that
was never live: **delete the function**, which is what happened
(`supabase/functions/index-listing-search/` removed from the repo).

If listing search-by-token is ever wanted, it needs a real design — a `tsvector`
column with a `GIN` index and a trigger that actually exists, or an extension of
the existing ILIKE path — not a port of code that was already inert.

---

## 2. `mirror-listing-media` — confirmed dead, and the runbook describing it is stale

The plan already said "Delete — superseded by `cron/mirror-to-r2.ts`". Checked
before deleting: grepping every `supabase.functions.invoke(` call site in both
mobile apps and the portal turns up exactly four functions —
`notify-offer` (×2), `presign-video-upload` (×7), and (once its call site is
found — see §3) `notify-showing-started`. Zero call `mirror-listing-media`.

`docs/r2-migration-runbook.md` still describes a client-side dual-write —
"after the Supabase upload, the app calls the `mirror-listing-media` Edge
Function… See `marketplace-app/src/services/supabase/media-upload.ts`
(`mirrorToR2`)". That function does not exist in either app today. The runbook
was accurate when written; Phase 4 making R2 the sole store for photos (not a
mirror target) evidently made the client-side call unnecessary and it was
removed without the runbook being updated — one more instance of this
migration's recurring lesson: a doc describing a code path is not evidence the
path still runs. Deleted the function; did not touch the runbook (historical
record, per its own header).

---

## 3. A sixth Edge Function: `notify-showing-started`

The plan's §9 table has five rows. There are six functions under
`supabase/functions/`. `notify-showing-started` sends the tenant an SMS resend
of their showing verification code plus an Expo push the moment a broker's rep
starts a showing (`start_broker_showing` succeeds) — same shape as
`notify-offer`, same file layout, same "best-effort, in-app row already
written by the RPC" contract.

It was missed for the same reason Phase 3 findings §1 missed 35 RPCs: the count
was built from `marketplace-app` conventions and this call site is
`partner-app`-only —

```
partner-app/src/services/showings.ts:50-52
  supabase.functions
    .invoke('notify-showing-started', { body: { showing_id: showingId } })
    .catch(() => {});
```

— and a literal grep for `functions.invoke(` (all on one line) misses it, since
the call wraps onto a second line. Confirmed by grepping across three lines
instead.

**Disposition:** no portal caller exists, so nothing here is urgent the way
`notify-offer`'s portal caller was. But Phase 8 will need this logic regardless,
and it is mechanically identical to work already being done in this phase
(§7), so it is ported now rather than left for Phase 8 to rediscover — the same
call Phase 4 made for `presign-video-upload`. New:

- `packages/api/src/notify-showing.ts` — `notifyShowingStarted(showingId, callerId)`,
  ported from the Edge Function onto Prisma. Same authorization
  (`assigned_rep_id`/`assigned_broker_id` must match the caller), same
  idempotency (no-ops outside `status = 'in_progress'`), same SMS + push
  content.
- `apps/api/src/routes/v1/showings.ts` — `POST /v1/showings/:id/notify-started`,
  wrapping it behind session identity.

`partner-app` still calls the Supabase Edge Function directly; this route has
no caller until Phase 8 swaps that transport. Built ahead of that need rather
than after it, matching how Phase 4 shipped photo/avatar/video presigning
before any mobile client used it.

---

## 4. `send-sms-hook` cannot be deleted yet — three of six functions can't

Re-reading the plan's own disposition literally ("Delete") against what's
actually live: `marketplace-app/src/services/auth-service.ts` still calls
`supabase.auth.signInWithOtp({ phone })` and `verifyOtp` directly — Supabase
Auth (GoTrue), not Better Auth, handles mobile's phone sign-in until Phase 8
moves the mobile transport. GoTrue's "Send SMS" hook is exactly
`send-sms-hook`. Deleting it now would break phone-OTP login for every mobile
user on today's build, for the sake of removing dead source ahead of the phase
that actually retires it.

The same reasoning applies to `presign-video-upload` and `notify-offer`:
mobile calls both directly today (§0). Only `notify-showing-started` has zero
mobile-independent risk either way, because nothing yet points a REST client at
its replacement.

**Corrected disposition:** all four still-live functions
(`send-sms-hook`, `presign-video-upload`, `notify-offer`,
`notify-showing-started`) stay deployed on Supabase, unmodified, until Phase 8
ships the mobile client swap and the 30-day grace window (§14.2) begins. What
Phase 6 actually moves is every **portal-side** or **dead** caller — which is
`notify-offer`'s single portal call site, plus the two fully-dead functions.

What was extracted now regardless, because it's useful before Phase 8 too:
`normalizeMsisdn` and `isSmsEthiopiaDelivered` moved into `@Gezalink/core-sdk`
with their Deno tests ported to vitest (`packages/core-sdk/src/sms/`), per the
plan's own instruction in §9. `packages/api/src/sms.ts` now imports them
instead of carrying its own (narrower — see §5) reimplementation.

---

## 5. `sms.ts`'s SMS Ethiopia success check was narrower than the Edge Function's

`send-sms-hook`'s `isSmsEthiopiaDelivered` accepts the gateway's real
acceptance shape (`{sent: true, id: 0, description: "Accepted for delivery"}`),
the legacy `{status: "success"}` shape, or a description/message containing
"accepted"/"success". `packages/api/src/sms.ts`'s `smsViaSmsEthiopia` (written
in Phase 2, pulled forward per §9's own instruction — see the module header)
checked only `parsed.status !== 'success'` — which the gateway's real
acceptance payload fails, since it carries no `status` field at all. Every
successful SMS Ethiopia send since Phase 2 would have been reported to the
caller as a failure.

Whether this fired in production depends on whether `SMS_PROVIDER=smsethiopia`
was ever actually configured (Africa's Talking is the default) — not checked
here, since that's a deployment fact, not a code fact. Fixed regardless: `sms.ts`
now calls the ported `isSmsEthiopiaDelivered` from `@Gezalink/core-sdk` (§4)
instead of its own narrower check.

---

## 6. The `notification_logs` audit write for phone OTP was silently dropped

The plan's §9 table is explicit: "Keep the `notification_logs` audit write
(cost tracking, §4.6) and keep **not** logging the OTP body." `send-sms-hook`
did this (`logSmsDelivery`, template `auth_otp`, provider + segment count in
`payload`, no message body). Checking Phase 2's port: `auth-server.ts` wires
Better Auth's `phoneNumber.sendOTP`/`sendPasswordResetOTP` straight to the bare
`sendSms` transport in `sms.ts` — no audit write anywhere in that path. Every
phone OTP sent since Phase 2 has left no `notification_logs` row, silently
losing the cost-tracking and delivery-debugging trail the plan named as a thing
to preserve.

Fixed with `sendAuthOtpSms` in `sms.ts` — `sendSms` wrapped with the same
audit write `send-sms-hook` made, wired into `auth-server.ts` in place of the
bare transport. Same never-log-the-body rule; the audit row's `payload` carries
only `{provider, segments}`.

---

## 7. `notify-offer`'s portal caller: no `job_outbox`, and why

The plan says "Enqueue to `job_outbox` rather than calling inline, so a slow SMS
gateway can't slow offer submission." Two things make that the wrong move for
this call site specifically:

1. **It sends no SMS.** `notify-offer` is an Expo push only — the in-app
   notification row (the actually-guaranteed delivery) is written by the SQL
   RPC before this ever runs. The slow-gateway risk the plan is guarding
   against doesn't exist on this path.
2. **`job_outbox` has no consumer yet.** `POST /internal/jobs/drain` (built in
   Phase 3) is a pull endpoint; nothing calls it until Phase 9's scheduler
   exists. Enqueueing now, with no drain loop running, means the push would
   never fire at all until Phase 9 ships — worse than the Edge Function call
   it replaces, not better.

`packages/api/src/public/offers.ts`'s `notifyOffer()` already wraps the call in
a `try { } catch { /* best-effort */ }` with no `await` blocking anything
downstream — that property survives unchanged. So the port is a straight
in-process swap: `getSupabaseAdmin().functions.invoke('notify-offer', …)` →
`notifyOfferParties(offerId)` (`packages/api/src/notify-offer.ts`), same
logic as the Edge Function, on Prisma instead of the service-role Supabase
client. Revisit routing this through `job_outbox` once Phase 9's drain loop is
real — the reasoning above is about sequencing, not a permanent objection.

---

## 8. What Phase 7 inherits

Four Edge Functions are still deployed and still called directly by mobile:
`send-sms-hook`, `presign-video-upload`, `notify-offer`,
`notify-showing-started`. All four have REST/in-process equivalents ready
(three already existed before this phase; `notify-showing-started`'s arrived
in it) — Phase 8's mobile client swap is what actually retires them, and only
after that should `supabase/functions/{send-sms-hook,presign-video-upload,
notify-offer,notify-showing-started}/` be deleted and undeployed from the
Supabase project (a dashboard/CLI action, not a repo change — left for Phase 8
or the cutover, like Phase 4 left the `gezalink-docs` bucket creation for a
human with dashboard access).
