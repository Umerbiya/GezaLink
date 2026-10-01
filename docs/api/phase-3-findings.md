# Phase 3 findings — the Fastify REST API

**Status:** Phase 3 complete. **Gate OPEN.**
**Run:** 2026-09-28, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §6, and
[`phase-2-findings.md`](./phase-2-findings.md), whose §1 (the RPC bridge) and §2.9
("what Phase 3 inherits") shape most of what follows.

Reproduce with:

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/verify-phase3.sh
```

---

## 0. Summary

The two Expo apps now have a REST surface. `apps/api` is a Fastify service that
mounts Better Auth at `/v1/auth/*`, exposes **84** Postgres functions and the five
direct table/view reads under `/v1/*`, and serves the scheduler at `/internal/*`.
Every one of those routes reaches the database through the *same*
`SET LOCAL ROLE` + `request.jwt.claims` transaction Phase 2 built, so all 107
`SECURITY DEFINER` functions, the 6 RLS policies and the three `mobile_*` views
work unchanged.

| Gate section | Result |
|---|---|
| A. Generated artefacts are current | **PASS** — 3 generators, output matches the committed copies, 84 routes |
| B. The four legs of the `auth` shim | **PASS** — `auth.uid()`, both `BYPASSRLS` roles, three non-`security_invoker` views, and the grants the direct reads depend on |
| C. Test suite with a database | **PASS** — 248 api-server tests, **zero skipped**, plus api-client / api / auth green, workspace type-check clean, api-client clean under React Native's TS config |
| D. The service boots and answers | **PASS** — guest reads 200, user-scoped reads 401, a `RAISE` code round-trips verbatim, `/internal/*` fail-closed, drains on SIGTERM |
| E. Coverage | **PASS** — all 84 mobile RPCs routed; the two on-behalf functions correctly absent; exactly 5 guest routes |
| Tests | **592 passing** — 248 `@Gezalink/api-server` (new), 238 `@Gezalink/api`, 43 portal, 22 `@Gezalink/api-client` (new), 21 core-sdk, 19 `@Gezalink/auth` |
| `pnpm type-check` | **8/8 packages clean** |

Six things came out differently from the plan. Two are corrections to its own
numbers (§1, §3); two are defects in *existing* code that Phase 3 was the first
thing to exercise (§2, §4); one is a design decision the plan's snippet got
backwards and that measurement settled (§5); and one is a gap Phase 3 deliberately
did not close, recorded so Phase 7 cannot miss it (§6).

---

## 1. Appendix A is 51 routes. The mobile apps call 84.

**This is the finding of Phase 3.**

The plan's Appendix A lists 51 RPCs; Phase 0 measured "49, all present live". Both
undercount, and not at the margin. Counted from the call sites in
`marketplace-app/src/**` and `partner-app/src/**`, the real number is **84**.

The 35 the appendix omits are not edge cases. They are the whole of `partner-app`'s
working day:

| Domain | RPCs the appendix does not list |
|---|---|
| Broker home | `get_broker_dashboard` |
| Calendar | `list_broker_slots`, `block_broker_slot`, `unblock_broker_slot`, `reschedule_broker_showing`, `notify_overdue_showings` |
| Showing lifecycle | `get_broker_showing`, `start_broker_showing`, `verify_broker_showing_code`, `complete_broker_showing` |
| Deals & payouts | `list_broker_deals`, `get_broker_deal`, `list_deal_payment_accounts`, `get_deal_commission_preview`, `close_broker_deal`, `clear_broker_deal` |
| Agreements | `save_agreement_draft`, `mark_agreement_tenant_signed`, `mark_agreement_owner_signed`, `register_agreement_photo` |
| Broker listings | `list_broker_listings`, `get_broker_listing`, `upsert_broker_listing`, `set_broker_listing_status`, `delete_broker_listing`, `renew_broker_listing` |
| Notifications | `get_broker_notifications`, `mark_broker_notification_read`, `mark_all_broker_notifications_read`, `get_notification_prefs`, `update_notification_prefs` |
| Application | `submit_broker_application`, `get_my_last_broker_application` |
| Boost / geography | `request_broker_boost`, `list_sub_cities` |

Had Phase 8 been planned against Appendix A, `partner-app` would have shipped a
forced update in which a broker could log in and see a dashboard, and could not
open a deal, sign an agreement, block a slot, complete a showing, or close a
payout. The plan's own effort estimate for Phase 3 (10 days) and Phase 8 (10 days)
was sized against 51.

Why the undercount happened is worth naming, because it is a repeatable mistake.
Appendix A was assembled from `marketplace-app`'s repos, where RPC names appear
literally as `supabase.rpc('name', …)` and a grep finds them. `partner-app` routes
almost everything through its own wrapper — `rpc<T>('name', args)` in
`src/services/rpc.ts` — so the same grep misses 35 call sites. The count is now
derived by a test (`apps/api/src/__tests__/registry.test.ts`) that reads **both**
patterns out of both apps' source, so it cannot drift again.

### Two functions in Appendix A that must NOT be on this surface

`submit_offer_on_behalf` and `respond_offer_on_behalf` are in Appendix A and are
called by **neither** mobile app. They are portal-side: a call-center agent acting
for a tenant, reached in-process through `packages/api/src/rpc.ts`
(`packages/api/src/public/offers.ts`).

Routing them would have put "act as another user" on an endpoint two consumer apps
can reach. They are deliberately absent from the registry, and both the gate and
`registry.test.ts` assert their absence rather than merely not adding them — the
difference being that an assertion fails if someone adds them later.

### Four of Appendix A's paths name a resource the function does not take

Appendix A was written without the signatures in hand. Four of its paths carry a
path parameter that binds to nothing:

| RPC | Appendix A | Actual signature | Route now |
|---|---|---|---|
| `owner_set_primary_media` | `PUT /v1/owner/listings/:id/media/primary` | `(p_media_id uuid)` — no listing id | `PUT /v1/owner/media/:mediaId/primary` |
| `owner_delete_listing_video` | `DELETE /v1/owner/listings/:id/video` | `(p_media_id uuid)` | `DELETE /v1/owner/video/:mediaId` |
| `broker_delete_listing_video` | (same shape) | `(p_media_id uuid)` | `DELETE /v1/broker/video/:mediaId` |
| `get_public_offer_counts` | `GET /v1/listings/:id/offer-counts` | `(p_listing_ids uuid[])` | `GET /v1/listings/offer-counts?p_listing_ids=a,b,c` |

A path parameter that binds to nothing is worse than a different path: it looks
authoritative and is silently ignored. `buildSpec()` in `rpc/registry.ts` now
**throws at module load** if a path parameter maps to no argument or an argument
maps to an absent parameter, so this class of mistake cannot be committed.

The last one also matters for behaviour, not just tidiness: `get_public_offer_counts`
is the batch call the listing *feed* makes — one request per page of cards, not one
per card. A per-listing route would have turned one query into fifty.

And one addition: `list_sub_cities` (an RPC returning active sub-cities in its own
shape) collided with Appendix A's `mobile_sub_cities` view read at
`GET /v1/geography/sub-cities`. Both are live, both are called by different
screens, so the RPC took `/v1/geography/sub-cities/active`.

---

## 2. `gezalink_app` could not read a single table

**The defect Phase 3 was the first thing to exercise.**

The gate caught it as `POST /internal/jobs/drain → 500`. The cause is not in that
route:

```
$ psql -c "select has_schema_privilege('gezalink_app','public','USAGE')"
 f
$ psql -c "select count(*) from information_schema.role_table_grants where grantee='gezalink_app'"
 0
```

`gezalink_app` — the role every application connection authenticates as — is
`NOINHERIT`, is a *member* of `anon`/`authenticated`/`service_role`, and has **zero
direct grants**. So a fresh connection cannot read one row of one table until
something switches role.

That is Phase 1 working exactly as designed. phase-1-findings §1 made it
`NOINHERIT` deliberately, so that claims-without-a-matching-role fails closed
instead of half-working. What was never followed through is the consequence for the
**ordinary Prisma data path**:

- the RPC bridge switches role per transaction → all 84 mobile routes work;
- the direct reads go through `withUser` → all 11 work;
- **everything else switches nothing**: `prisma.profile.findUnique(...)`, every
  portal Server Action, all twelve cron runners, the `job_outbox` drain. Every one
  of them fails with `42501 permission denied for schema public`.

This was invisible until now because nothing had run a real service against the
self-hosted database. Phase 1 and Phase 2's gates are psql scripts connecting as
the superuser; Phase 2's 321 tests mock `@Gezalink/database` (its own vitest config
says so). Phase 3 is the first code to open a pooled `gezalink_app` connection and
issue a Prisma query.

### The fix, and why it is a startup parameter

`packages/database/src/client.ts` now passes `options: '-c role=service_role'` when
constructing the pool. phase-2-findings §2.9 already prescribed exactly this shape
after `scripts/migrate-auth-users.ts` hit the same wall:

> Set it as a **connection startup parameter** (`options: '-c role=service_role'`),
> not on the `connect` event, so nothing can race a query ahead of it.

Measured, because the interaction with `withUser` is the part that matters:

| | `current_user` | `job_outbox` readable |
|---|---|---|
| no `options` | `gezalink_app` | **denied** |
| `-c role=service_role` | `service_role` | yes |

and inside a `withUser` transaction it is `authenticated`, reverting to
`service_role` at commit. `SET LOCAL` reverts to the *session* value, which is now
the startup role — so the isolation property the whole phase rests on is unchanged.

**This is parity, not an escalation.** `service_role` is `BYPASSRLS`, and it is
precisely what the portal's Prisma path already had under Supabase: it used the
service-role key and RLS did not apply to it. The mobile REST surface never runs at
this role — every RPC and every direct read switches to `authenticated`/`anon`
first.

Two deployment notes, both easy to lose:

- **pgBouncer includes `options` in the pool key.** A single constant value is
  required; making it conditional per request would fragment the pool.
- **Hyperdrive does not forward startup options**, so the portal's Workers deploy
  cannot use this. One more reason Phase 7 is load-bearing rather than cosmetic —
  and `DATABASE_SESSION_ROLE` exists as an override for whatever Phase 7 decides.

The gate now asserts both halves of the property (`NOINHERIT`, zero direct grants)
so the fix cannot be removed silently.

---

## 3. Three client error codes no live function raises

The plan's §3.4 is right about the mechanism and wrong about the scope.

It says `partner-app/src/services/rpc.ts` maps "~50" codes. It maps 50, and
**`marketplace-app` has five more maps the plan does not mention** —
`offers-repo.ts`, `owner-listings-repo.ts`, `boost-repo.ts`, `contact.ts`,
`find-me.ts`. Between the six, **56 codes** are looked up as keys against the bare
`RAISE EXCEPTION` text.

Checked against every `raise exception '…'` in
`infra/postgres/extracted/functions.sql`, 53 of 56 are producible. Three are not,
anywhere:

```
blocked_by_admin      profile_not_found      slot_not_available
```

They were not producible through PostgREST either — they are dead copy, for codes
that either never shipped or were renamed. So §3.7's criterion *"Every `partner-app`
`MESSAGES` key is producible"* is literally unsatisfiable, and the honest thing was
to say so. `error-contract.test.ts` asserts the 53 real ones round-trip verbatim and
pins the three dead ones as an exact list, so a *new* dead key or one of these
coming alive both fail the test. Faking a path that raises them would have been a
test lying about its subject.

### What the envelope carries, and why twice

```
200 → { "data": <T>,  "error": null }
4xx → { "data": null, "error": "<code>", "message": "<code>" }
```

The plan's envelope specifies `error`. `message` carries the same string because
**that is the field all six client maps index**:

```ts
return { data: null, error: MESSAGES[error.message] ?? … };
```

Carrying it twice costs a few bytes and means Phase 8 can migrate those 27 files
gradually instead of atomically. Without it, every one of the 56 lookups misses on
day one and the user sees a raw code — or worse, the generic "Something went wrong"
that hides a precise, actionable message like "That time slot is no longer
available."

### Prose exceptions are suppressed

Not every exception in the database is a code. Three triggers raise sentences
(`'invoice_number is immutable'`, `'closing_price is immutable once a deal is
closed'`, `'commission_rule_id is frozen once set'`), and a constraint violation
produces a paragraph naming the table, the constraint and often the offending
value. `isRaiseCode()` — lowercase snake_case, ≤49 characters — gates the pass-through,
and anything else becomes `internal_error` with the original logged server-side.
Both apps already render an unmatched key as "Something went wrong", so nothing the
user sees changes, and the schema stops describing itself to the internet.

---

## 4. Two cron jobs shared one advisory lock, and one of them never ran

Found while transcribing the portal's lock ids into `/internal/cron/*`:

```
apps/portal/src/app/api/cron/contact-attempt-expiry/route.ts:16:  const lockId = 2009;
apps/portal/src/app/api/cron/mirror-to-r2/route.ts:20:          const lockId = 2009;
```

and in `apps/portal/cron-entry.ts`:

```ts
'*/5 * * * *': ['/api/cron/contact-attempt-expiry', '/api/cron/mirror-to-r2'],
```

dispatched concurrently through one `Promise.all`. So on every five-minute tick the
two contend for `pg_try_advisory_lock(2009)`: one wins, the other gets `false`,
returns **429 "Job already running"** and does not run at all. Which one loses is a
race.

Both have been firing at roughly half their intended rate, nondeterministically,
since the ids were assigned — with nothing in any log to suggest a bug, because 429
is the documented, deliberate response to a double-fire. `mirror-to-r2` is the R2
dual-write backfill (Phase 4's prerequisite) and `contact-attempt-expiry` expires
call-center contact attempts, so the visible symptom is "the R2 backfill is slower
than expected" and "some contact attempts expire late" — neither of which looks like
a lock collision.

2007 was the one unused id in the 20xx block. `mirror-to-r2` now takes it in **both**
the portal route and `/internal/cron/mirror-to-r2`, because the two callers must
contend on the same lock per job for running both during the Phase 7/9 transition to
be safe. `route-surface.test.ts` asserts all twelve ids are distinct.

Two smaller corrections while in there:

- **`/internal/cron/*` is `POST`, not `GET`.** The portal's routes are `GET` because
  Cloudflare's `scheduled` handler synthesises a `Request` with no method control. A
  Node scheduler has no such constraint, and these are not reads: they expire offers,
  move listings between states and create payout rows. A mutating `GET` is one
  prefetch or one crawler away from firing a job.
- **`CRON_SECRET` unset now refuses everything.** The portal's `isAuthorizedCron`
  allowed *everything* in that case. An unauthenticated endpoint that can expire
  offers and create payouts is not an acceptable dev convenience. The comparison is
  also `timingSafeEqual` rather than `===`.

---

## 5. Positional binding cannot express what PostgREST did

The plan's §3.2 snippet calls RPCs with **named** arguments:

```ts
const placeholders = keys.map((k, i) => `${quoteIdent(k)} => $${i + 1}`).join(', ');
```

The first implementation here ignored that and bound **positionally**, to match
`packages/api/src/rpc.ts`, which has done so since Phase 2 and which ten portal call
sites are written against. That was wrong, and the running service proved it:

```
POST /v1/listings/<id>/contact-attempt  {"p_device_id":"dev-1"}
  → 422 invalid_input
```

`create_contact_attempt(p_listing_id, p_contact DEFAULT NULL, p_device_id DEFAULT NULL)`
called by a guest supplies the 1st and 3rd arguments and omits the 2nd. Positionally
that is inexpressible: `SELECT fn($1, $2, $3)` has a slot for every parameter, and
in Postgres **binding NULL is not the same as leaving an argument out**. The first
implementation truncated the list at the last supplied argument and rejected any
gap — which is exactly the shape of the most common guest request on the platform.

The distinction is not academic. These defaults are not all NULL:

```sql
owner_create_listing(… p_bedrooms integer DEFAULT 0,
                       p_is_furnished boolean DEFAULT false,
                       p_construction_status text DEFAULT 'ready_to_move' …)
get_my_offers(p_limit integer DEFAULT 20, …)
owner_list_offers(… p_bucket text DEFAULT 'all')
```

Binding NULL for any of them overwrites a meaningful default with nothing — a
listing with no construction status, a page size of NULL.

`callRpcAs` now accepts **either** shape: an array binds positionally (Phase 2's ten
call sites, untouched), an object binds named (every REST route). 83 of the 84
functions' arguments are optional at least once, so this is the mode that matters.

### The generator had the same bug from the other direction

`infra/postgres/extracted/functions-index.txt` is built with
`pg_get_function_identity_arguments()`, which by definition **omits DEFAULT
clauses** — it produces the signature you would pass to `DROP FUNCTION`. Parsed from
there, every one of the 83 optional arguments looked required, and the API answered
`{"error":"invalid_input","message":"p_name: Required"}` to requests the database
would have accepted.

`functions.sql` is `pg_get_functiondef()` output and carries the defaults. The
generator reads arguments from there now and uses the index as a *cross-check* that
names and types agree between two independent extractions. `registry.test.ts`
re-derives all three facts (names, types, **required**) from the extraction for all
84 functions, so a stale generated file fails the suite rather than production.

### Why there is no zod return schema

The plan's §3.3 asks the registry to declare a "zod return schema". It does not have
one, deliberately, because §3.7's first exit criterion is *"byte-identical payloads
to PostgREST"*. These functions build their own JSON with `jsonb_build_object` in
their bodies; parsing and re-serialising it through a schema is not byte-identical,
and a schema one nullable field out of date would start silently **deleting** fields
from a response that used to work. Arguments are untrusted input and are fully
validated; payloads are passed through exactly as Postgres produced them. The same
reasoning is why `fastify-type-provider-zod`'s serializer compiler is not registered.

---

## 6. What Phase 3 deliberately did not close

### The revocation deny-list has no self-hosted replacement

§3.6 says "drop `@upstash/*` from `packages/api`". Done —
`packages/api/src/redis.ts` is `ioredis` against the self-hosted server, and both
`enforceRatelimit()` and the eight named limits in `public/rate-limit.ts` sit on one
sliding-window implementation with the windows transcribed unchanged.

`packages/auth/src/revocation.ts` is a **third** consumer and was left alone, for a
reason rather than by omission: it runs in Edge middleware, where a TCP client will
not load, so it speaks HTTP to Upstash's REST endpoint. It never depended on the
`@upstash/*` packages at all.

**The self-hosted Redis has no REST interface, so this has no replacement.** It
keeps working until the Upstash account goes away, and then:

- `checkRevoked()` returns `'unknown'` on every call → the middleware falls back to
  an authoritative database read. Fail-closed, one extra query per `/admin/*`
  request. Acceptable.
- `markRevoked()` **throws in production** → revoking an admin's access starts
  failing outright. Not acceptable.

Resolving it requires a decision Phase 3 cannot make, because it depends on the
portal's runtime: run the middleware under Node (Next 16 supports it) and use
`ioredis`, or keep it on Edge and add an `/internal/revocation/:userId` route for it
to `fetch`. **Phase 7 picks the runtime, so Phase 7 picks this.** Recorded in the
risk register, in `revocation.ts`'s header, and in `apps/portal/.env.example`.

### Rate limiting is off on Workers until Phase 7

`ioredis` needs a TCP socket; Cloudflare Workers cannot open one, and `REDIS_URL` is
not set there. So `getRedis()` returns null and every limit is a silent no-op — the
same behaviour the portal had whenever the Upstash variables were absent. This is
the plan's own ordering (§3.6 before Phase 7), stated here because "rate limiting
silently off" is a security-relevant difference that should not be discovered from a
log line.

### The thirteenth cron job cannot move yet

Twelve of the portal's thirteen `/api/cron/*` routes are now also reachable at
`/internal/cron/<job>`, calling the same `@Gezalink/api/cron/*` function — one
implementation, two callers, so Phase 9 is a change of caller rather than of
behaviour.

`notifications` (the notification-retry pass, lock 1001) is absent.
`processNotificationRetries()` lives in `packages/api/src/notifications.ts`, which
carries `'use server'` and a top-level `import { revalidatePath } from 'next/cache'`,
making the module unimportable from a plain Node process. That is the exact
constraint phase-2-findings §3.1 hit with `sendSms` and solved by extracting
`sms.ts`.

The function's own body needs none of it (prisma plus the SMS/Telegram/WhatsApp
senders), so the fix is the same extraction. Left for Phase 9 — the phase that
actually calls these routes — because doing it now means moving `_sendTelegram` and
`_sendWhatsApp` out of a 700-line module for a caller that does not exist yet.

### `job_outbox` has a drain protocol but no handlers

`POST /internal/jobs/drain` claims oldest-first with `FOR UPDATE SKIP LOCKED` (so two
schedulers are safe), and then **releases the claim** for any `kind` it has no
handler for, recording why in `last_error`. Handlers arrive with the phases that
produce the work: Phase 6's `search_index`, the media pipeline's `watermark` if it is
ever revived. Discarding work because this build does not recognise it yet would
defeat the point of making the queue durable.

---

## 7. Smaller corrections that were in the way

| Where | What | Why it mattered |
|---|---|---|
| `packages/database/src/client.ts` | `@prisma/client/edge` → runtime choice between edge and standard | phase-2-findings §2.9 warned "the edge Prisma client cannot run under Node at all". Measured: it imports fine and fails on the **first query** with `Unknown file extension ".wasm" for …/query_compiler_fast_bg.wasm`. `apps/api` is a Node process, so without this the service boots, answers `/health`, and 500s on everything touching the database. The edge import stays static (the Workers bundler must see it); the Node client loads through `createRequire`. |
| `packages/database/src/client.ts` | the no-connection-string fallback proxy's `$transaction` | It only handled the array form. Handed the *callback* form — which the RPC bridge must use, because `SET LOCAL` has to share a transaction with the statement it scopes — it threw `fns.map is not a function`: a TypeError from inside a Proxy, with no mention of `DATABASE_URL` in the stack. It cost twenty minutes of debugging a missing env var. Both forms handled now. |
| `packages/api/src/rpc.ts` | mechanism extracted to `rpc-core.ts` | §2.9 says "reuse it rather than writing a second one". Reusing it *literally* is impossible: it resolves the caller via `getServerSession()`, which reads `next/headers`. The mechanism moved; the exported surface is unchanged, so all ten call sites are untouched. |
| `packages/api/src/public/rate-limit.ts` | `next/headers` top-level → lazy import | It made the module unloadable outside a Next request scope, and therefore unloadable from Fastify and from the Phase 9 scheduler, both of which import modules that import this one. Same reasoning as `sms.ts`. |
| `apps/portal/src/app/api/cron/mirror-to-r2/route.ts` | `lockId` 2009 → 2007 | §4. A live bug. |
| `turbo.json` | `DATABASE_URL` added to the `test` task's `env` | turbo strips env vars it is not told about, so the integration suites were **skipping themselves** — 19 tests that never ran, reported as a pass. The gate now asserts the skip count is zero, which is the same class of error as phase-2-findings §5b's estimate-versus-count confusion. |
| `package.json` | `dev:public-web` removed | It filters `@Gezalink/public-web`, an app `CLAUDE.md` says was deleted and merged into the portal. |

---

## 8. What Phase 4 inherits

**The video-presign RPCs are routed but the storage behind them is not finished.**
`owner_request_video_upload` and `broker_request_video_upload` are live at
`/v1/{owner,broker}/listings/:id/video/presign` and return whatever the SQL function
returns today. Phase 4 replaces `supabase/functions/presign-video-upload`; the route
does not need to change, only what the function hands back.

**`resolveMediaUrl` is untouched and still the single resolver.** Nothing in this
phase constructs a media URL. Phase 4's flip is still one env var.

**The direct reads are where a storage change will show first.**
`GET /v1/listings` and `/v1/listings/media` return `storage_url` straight from the
view. When R2 becomes authoritative, those are the two payloads whose values change,
and `mobile_listing_media`'s column list is transcribed in
`apps/api/src/routes/v1/direct-reads.ts`.

**Do not add a response schema to make a payload "cleaner".** The reasoning is in §5
and in `rpc-routes.ts`'s header: byte-identical payloads are an exit criterion, and a
schema that drifts deletes fields silently.

**`withUser` is the only way to touch the database from a request path.** Not a
convention — a bare `prisma.*` call runs as `service_role` (§2), which is
`BYPASSRLS`, so it will happily return every user's rows with no error. Any new route
that reads user-scoped data goes through `withUser` or it is a data leak that tests
pass.
