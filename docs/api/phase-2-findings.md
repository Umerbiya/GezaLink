# Phase 2 findings — identity on Better Auth

**Status:** Phase 2 complete. **Gate OPEN.**
**Run:** 2026-09-28, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §5,
and [`phase-1-findings.md`](./phase-1-findings.md), whose §1 (ownership is a leg
of authorization) and §1.9 (the `auth.users` view is Phase 2's to apply) shape
most of what follows.

Reproduce with:

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/provision-selfhost-db.sh
psql "$SELFHOST_URL" -f packages/database/prisma/migrations/20260928120000_better_auth_identity/migration.sql
infra/scripts/verify-phase2.sh
pnpm test && pnpm type-check
```

---

## 0. Summary

Supabase Auth is gone from every code path that establishes or reads a session.
`auth.users` is now a **view over Better Auth's `ba_user`**, and the three
`SECURITY DEFINER` functions the mobile apps depend on read it without being able
to tell the difference — measured, not assumed.

| Gate section | Result |
|---|---|
| A. Better Auth tables exist with the right shape | **PASS** — 5 tables, every `id` and `userId` a `uuid` |
| B. Authorization posture on those tables | **PASS** — RLS on, zero policies, no `anon`/`authenticated` grant, all owned by `gezalink_owner` |
| C. `auth.users` is a view with the Phase 1 column contract | **PASS** — 7 columns, `id uuid`, `email_confirmed_at timestamptz`, not `security_invoker` |
| D. The three readers work **through** the view | **PASS** — `become_owner()` self-heals a missing profile; `get_broker_context()` reads the email; `adopt_guest_activity()` runs |
| E. Identity reconciles with `profiles` | **PASS on structure; data load still not run** — verified in both directions with fixtures, including that a profile with no `ba_user` *closes* the gate |
| Tests | **321 passing** — 238 `@Gezalink/api`, 43 portal (new), 21 core-sdk, 19 `@Gezalink/auth` (new) |
| `pnpm type-check` | **6/6 packages clean** |
| `pnpm --filter @Gezalink/portal build` | **compiles** — the Better Auth handler, the Edge-runtime middleware and `better-auth/cookies` all bundle |
| `infra/scripts/verify-phase1.sh` | **still OPEN** — after two repairs to the gate itself (§5b), neither a database regression |

Five things came out differently from the plan. Two are corrections to the plan's
own instructions (§1, §2); one is work the plan schedules for a later phase but
that Phase 2 cannot ship without (§3); one is a capability the plan assumed exists
and does not (§4); and one is a regression Phase 2 would have introduced silently
(§9). §4b records two Better Auth endpoint mismatches that type-check cleanly and
fail at runtime — the class of mistake most likely to recur in Phases 3 and 6.

---

## 1. `createClient()`'s callers do not want what §2.5 says they want

**This is the finding of Phase 2.**

The plan's §2.5 says of the Supabase client helper:

> `createClient()` is removed — it leaked the Supabase client type. Audit its
> callers first; each one wants either `getServerSession()` or prisma directly.

The audit says there are **three** kinds of caller, not two. Of its 14 call
sites:

| Callers | What they actually want |
|---|---|
| 3 | a session read → `getServerSession()`, as the plan says |
| **10** | **a Postgres function called with `auth.uid()` set** |
| 1 | a Supabase **Edge Function** invocation (Phase 6's concern, not identity) |

The ten are `submit_offer`, `respond_offer`, `withdraw_offer`,
`report_fall_through`, `get_my_offers`, `get_offer_thread`, `get_offer_contact`,
`get_public_offer_counts`, `submit_offer_on_behalf` and
`respond_offer_on_behalf`. Every one is a `SECURITY DEFINER` function that
authorizes the caller internally via `auth.uid()`, and the *only* reason a
session-bound Supabase client was used instead of the admin client is that it
forwarded the user's JWT so `auth.uid()` would resolve.

They want neither of the plan's two options. They want the RPC bridge the plan
schedules for **Phase 3.2** — and they cannot wait for it, because the moment
Supabase stops issuing cookies those clients carry no JWT, `auth.uid()` returns
`NULL`, and every one of those functions starts refusing writes or returning
empty reads. That is Phase 0 §5's failure mode exactly: *the SQL runs and
silently returns nothing.*

### The resolution

`packages/api/src/rpc.ts` — the portal-side half of Phase 3.2, landed here:

```ts
await prisma.$transaction(async (tx) => {
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ${dbRole}`);          // authenticated | anon
  await tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', $1, true)`, claims);
  return tx.$queryRawUnsafe(`SELECT public.${name}(${placeholders}) AS result`, ...values);
});
```

Four details that are load-bearing rather than stylistic:

- **Both statements, not one.** phase-1-findings §1: claims without the matching
  database role give a correct `auth.uid()` and a `current_user` that cannot read
  the table. `gezalink_app` is `NOINHERIT`.
- **`SET LOCAL`, never `SET`.** Under transaction-mode pooling a plain `SET`
  leaks onto the next connection the pooler hands out — one request's identity
  becoming another's. `prisma.$transaction` is what pins every statement to one
  backend.
- **`set_config(..., true)` with a bind parameter**, not a concatenated
  `SET LOCAL request.jwt.claims = '…'`. A `SET`'s right-hand side cannot be
  parameterised, and building that string is how a claims payload becomes an
  injection point.
- **Explicit per-argument casts.** PostgREST resolved a function's parameter
  types from the catalog before binding; a raw `SELECT fn($1, $2)` does not, so a
  JS string bound for a `numeric` or `date` fails with "could not determine data
  type of parameter". Call sites now declare `{ value, cast: 'numeric' }`, which
  also puts each argument's intended type next to the value.

One more thing the conversion surfaced: `get_public_offer_counts` is
`RETURNS TABLE(...)`, so it needs `SELECT * FROM fn(...)`, not `SELECT fn(...)` —
which would return a column of composites. It is also legitimately callable by a
guest (it is the "N people negotiating" badge on public listing cards). Both are
now explicit options on `callRpc` rather than inferred.

### The error contract nearly broke, twice

The plan flags this for Phase 3 (§3.4, "error contract — the easily-missed
regression"). Phase 2 hit it early, in two independent places.

**First:** `rpcError()` in `public/offers.ts` uses `error.message` *as a lookup
key* into `OFFER_ERROR_MESSAGES` (`offer_not_found`, `not_your_turn`, …).
PostgREST surfaced the bare `RAISE EXCEPTION` text there. Prisma does not — and
not in the shape the docs suggest. Read out of the installed client's runtime:

```js
new PrismaClientKnownRequestError(
  `Raw query failed. Code: \`${originalCode}\`. Message: \`${originalMessage}\``,
  'P2010',
  { driverAdapterError: e },      // NOT { message, code }
)
```

On the driver-adapter path this repo uses, the `RAISE` text is inside the
*message*, backtick-quoted, and `meta` carries the original error rather than a
`message` field. A first implementation that checked `meta.message` would have
returned the whole wrapper string, missed every lookup, and shown "Something went
wrong" for every RPC failure in the offer flow. `extractPgMessage()` now tries
`meta.driverAdapterError.cause.originalMessage`, then the `` Message: `…` ``
capture, then `meta.message` — with six tests pinning the real strings.

**Second, and worse:** `authErrorCode()` in `public/auth-core.ts` classifies
provider error text into stable codes the auth modal renders. Better Auth's
message for a bad credential is `"Invalid email or password"`
(`BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD`). The existing matcher looked for
`"invalid login credentials"` — Supabase's wording — and then fell through to a
`m.includes('password')` catch-all returning **`weak_password`**. So every failed
sign-in, on the portal and the marketplace, would have told the user *their
password was too weak*. Supabase's phrasing happened not to collide, which is why
the ordering worked until now. Fixed, with the Better Auth clause placed
deliberately above the catch-all, and six tests naming the exact strings.

---

## 2. The Better Auth instance cannot live where §2.2 puts it

The plan's §2.2 puts the instance in `apps/api/src/auth/index.ts`. Two reasons
that cannot work for Phase 2:

1. `apps/api` is **Phase 3's deliverable**. It does not exist.
2. Even once it does, §2 requires the portal to reach identity **in-process**
   rather than over HTTP. One instance therefore has to be importable from both
   surfaces.

So `packages/auth` exports a **factory** (`createGezalinkAuth`), and the
singleton is constructed in `packages/api/src/auth-server.ts` — the package both
the portal and the future Fastify service already import. Phase 3 mounts
`auth.handler` rather than constructing a second copy.

This also settles a dependency question. `packages/auth` needs `sendSms` and the
email templates, which live in `packages/api`; `packages/api` needs
`packages/auth`. Injecting the transports through the factory keeps the two
packages **acyclic** instead of importing each other.

### Three smaller corrections to §2.2's snippet

- **`user.additionalFields.phoneNumber` collides.** The `phoneNumber` plugin
  already owns `phoneNumber` *and* `phoneNumberVerified` on the user model.
- **`generateId: 'uuid'`** is the adapter's own documented mode, so the column
  type and the generator cannot drift. The plan's `crypto.randomUUID()` works,
  but this is the line everything depends on: `Profile.id` *is* the old
  `auth.users.id`, 59 models hang off it, and the view casts `u.id::uuid` inside
  a `SECURITY DEFINER` function on a mobile request path.
- **`sendAuthEmail` does not exist, and neither does anything like it.** See §4.

The field set itself was **generated** from the configured instance
(`@better-auth/cli generate` against `createGezalinkAuth`) and transcribed into
`schema.prisma`, so the library and the schema cannot disagree about a column.
Three edits on top: `@db.Timestamptz(6)` everywhere (the generator emits bare
`DateTime`, i.e. *without* time zone — a session `expiresAt` that carries no zone
is a bug waiting for a server in a different one), `@@schema("public")`, and the
`ba_*` table names.

---

## 3. Two prerequisites the plan schedules elsewhere

### 3.1 `sendSms` (plan §6.1) — the plan already knew

§2.2 says it: "Phase 6 must extract them into an exported `sendSms(phone, text)`
— see 6.1 — before this import is valid." Done, as `packages/api/src/sms.ts`.
The constraint the plan does not spell out is *why* it has to be a new file:
`notifications.ts` carries `'use server'` and imports `next/cache`, so it cannot
be imported from a non-Next context at all, and the providers were private
helpers reachable only through `dispatchNotification()`. `sms.ts` has no
`'use server'` and no `next/*` import, and must keep it that way — the portal,
Fastify (Phase 3) and the scheduler (Phase 9) all import it.

### 3.2 The RPC bridge (plan §3.2) — see §1

---

## 4. Nothing in this repository has ever sent an email

The plan's §2.2 passes `sendAuthEmail(email, otp)` to the `emailOTP` plugin, and
§2.7 says admin invites go out "via `notifications.ts`". Neither exists:

- **GoTrue owned every auth email.** The staff 2FA code, the marketplace email
  OTP, password reset and the admin invite link were all sent by Supabase from
  its own SMTP configuration. The old `/api/auth/login` route even says so, in a
  comment pointing at a dashboard setting: *"enable Email OTP in Supabase Auth
  and include `{{ .Token }}` in the template."* That is configuration nobody
  could see from the code, and Phase 2 deletes the thing that read it.
- **`notifications.ts` has no email channel.** Its `DispatchPayload` covers
  sms / push / telegram / whatsapp / in-app.

So `packages/api/src/email.ts` is new: HTTP providers only (Resend or a generic
gateway — no SMTP client and therefore no native dependency), the same
fail-closed-in-production / logged-no-op-in-dev contract as `sms.ts`, and the four
templates GoTrue used to own. The dev no-op prints the OTP, which is how a
developer finishes a local login.

**This is the most likely thing to be missed at cutover.** Without `EMAIL_FROM`
and a provider key in production, staff 2FA cannot complete — nobody can sign in
to the portal at all. `email.ts` throws rather than silently dropping the
message, and `.env.example` now says so where someone will read it.

---

## 4b. Two endpoint mismatches that type-check cleanly and fail at runtime

Both were found by reading the installed library's source rather than trusting the
method names, and neither would have been caught by `tsc` or by the test suite.
They are recorded because the *class* of mistake will recur in Phases 3 and 6:
Better Auth's `auth.api.*` surface is broad, and two endpoints that look
interchangeable often are not.

### `setPassword` refuses an account that already has a password

`auth.api.setPassword` is server-only, which is what the password-setting paths
want. But its last branch is:

```js
if (!account)        { linkAccount(...);  return { status: true } }   // no credential yet
if (!account.password) { updateAccount(...); return { status: true } } // credential, no password
throw APIError.from('BAD_REQUEST', BASE_ERROR_CODES.PASSWORD_ALREADY_SET);
```

So it works for *finishing a registration* and fails for the two cases that
matter most — a forgot-password reset and a settings change — because those are
precisely where a password already exists. The alternative, `changePassword`,
requires `currentPassword`: a user in the reset flow does not have it by
definition, and the sudo-gated change in `account.ts` holds a signed proof that
the password was checked in the last five minutes, not the password itself.

Neither endpoint fits, so `setUserPassword(userId, newPassword, { keepSessionToken })`
in `packages/auth/src/admin.ts` writes the credential directly and makes the
session handling explicit — which turned out to be the part worth being deliberate
about:

- the **caller's own session survives**. Without that, an OTP-verified reset would
  sign the user out at the moment of success, and the settings page would log you
  out for changing your own password;
- every **other** session is deleted, which is what makes a reset a real recovery
  action for a compromised account. It is the same thing Better Auth's
  `revokeSessionsOnPasswordReset` does on the token-link path.

### The OTP is namespaced by type, and only one namespace is verifiable

The `emailOTP` plugin stores each code under `toOTPIdentifier(type, email)`. The
endpoint that verifies a code *and establishes a session* — `signInEmailOTP`, which
is what the reset flow needs, because the subsequent `setNewPassword()` authorizes
off that session — reads exactly one key:

```js
await atomicVerifyOTP(ctx, opts, toOTPIdentifier("sign-in", email), otp);
```

`startPasswordReset()` originally sent with `type: 'forget-password'`, which is the
semantically obvious choice and stores under a **different** key. Every emailed
reset code would have come back "incorrect or has expired" — a total failure of the
marketplace password-reset flow, with a plausible-looking error message and nothing
in any log to suggest a bug.

It now sends `type: 'sign-in'`, which is also the honest description of the flow:
the code signs the user in, and being signed in is what authorizes setting a new
password. Better Auth *does* have a purpose-built pair
(`/email-otp/request-password-reset` + `/email-otp/reset-password`) but it verifies
and sets the password in **one** call, which does not fit this UI's three steps
(send → verify → choose a password on a separate screen). The one cost is that the
`sign-in` email template now serves both flows, so its wording was made true for
both.

The same namespacing makes three other pairings worth stating explicitly, since all
of them now have to agree:

| Flow | Sent as | Verified by |
|---|---|---|
| staff 2FA (`/api/auth/login` → `/verify-2fa`) | `type: 'sign-in'` | `signInEmailOTP` |
| marketplace email registration | `type: 'sign-in'` | `signInEmailOTP` |
| marketplace password reset (email) | `type: 'sign-in'` | `signInEmailOTP` |
| marketplace phone (all three flows) | `sendPhoneNumberOTP` | `verifyPhoneNumber` |

---

## 5. Corrections that were not in scope but were in the way

| Where | What | Why it mattered |
|---|---|---|
| `users.ts` ×2, `brokers.ts` | `auth.admin.listUsers()` + `Array.find()` → `findAuthUserByEmail()` | `listUsers()` is **paginated, 50 per page**. Three duplicate-email / orphan-reuse checks were searching page one. There are 23 auth users today, so it works; it silently stops working at 51. The replacement is an indexed single-row lookup. |
| `login/route.ts`, `session-security.ts`, `public/auth.ts` | "sign in against a throwaway client whose cookie adapter discards everything" → `verifyCredential()` | Three places need to check a password *without* granting a session. All three did it by signing in and throwing the session away, which minted a real server-side session on **every** password check, including failed ones — on the portal login path and the financial-action re-auth path. |
| `verify-2fa/route.ts` | `supabase.auth.signOut()` → `revokeAllSessions()` | The "this account is not permitted" branch called `signOut()` on a throwaway client to "tear the just-minted session down". It removed cookies we were about to discard anyway; the server-side session stayed valid. Now the row is deleted. |
| `session-security.ts` | sudo-cookie HMAC key `SUPABASE_SERVICE_ROLE_KEY` → `BETTER_AUTH_SECRET` | It had to move regardless (the old key disappears), and the new home is more appropriate — the same secret already signs the session cookie. The old var is still accepted as a fallback so deploying Phase 2 does not invalidate every in-flight sudo window mid-payout. Phase 12 removes it. |
| `session-security.ts` | `reauthenticate()` required `user.email` | It bailed without one, which would lock a phone-only staff account out of every financial action. Verification is by user id now; the credential belongs to the user, not to the address. |
| `broker-applications.ts` | dead `createServiceClient()` deleted | Zero call sites. It was the only reason the module imported `@supabase/ssr`. |
| `middleware.ts` | `ROUTE_RULES` extracted to `lib/route-rules.ts` | The plan's §2.8 asks for the 30+ rules to be verified per role. Not possible while the table is a local constant in a module importing `next-intl`, `next/server` and the cookie helpers. The middleware still has the only copy, and the extracted module imports nothing — preserving the "proxy bundle stays dependency-free" property the original comment cared about. 43 tests now cover it, including the first-match-wins ordering that eight "must precede" rules depend on. |

---

## 5b. Phase 1's gate needed two repairs, one of them its own bug

`verify-phase1.sh` went red the moment Phase 2's migration applied. Neither cause
was a regression in the database, but both were worth fixing rather than
explaining away — a gate that reports a false failure is a gate people stop
running.

**Phase 2 legitimately adds five tables.** Three of Phase 1's parity checks are
counts against the Phase 0 measurement of live, with `job_outbox` hard-coded as
"the one object this phase adds" (66 vs 61 tables, 62 vs 57 RLS tables, 482 vs 462
privileges — the last being 5 tables × 4 privileges granted to `service_role`).
Replaced with a single `ADDED_TABLES` list that feeds all three, so Phase 3 adds
one line instead of chasing three magic numbers.

**Its data-load skip used a statistics estimate, not a count.** Section F skipped
on `sum(n_live_tup) = 0` from `pg_stat_user_tables` — a *planner estimate* that
does not return to zero when rows are deleted; it waits for autovacuum. Phase 2's
fixture testing inserted and removed rows, which left the estimate non-zero and
made the section run against an empty database, reporting **forty-odd false
failures** about missing data. It now counts `public.profiles` exactly.

That second one is worth flagging beyond this file: the same estimate-vs-count
confusion would have made the Phase 11 cutover rehearsal report a clean data load
against a database that had none, which is the direction of error that matters.

---

## 6. What the middleware does now, and the two fail-closed paths

The plan's §2.6 offers a choice and recommends one. This implements the
recommendation, with the failure modes made explicit because they are where this
kind of change goes wrong.

**Before:** base64-decode the chunked `sb-<ref>-auth-token` cookie *without
verifying its signature*, then one `fetch` to the Supabase REST API **with the
service-role key** to read `profiles.role` / `assignment_status`.

**Now:** one **signature-verified** read of Better Auth's cookie cache
(HMAC-SHA256, `strategy: 'compact'`), which also carries `portalRole` and
`assignmentStatus` — stamped onto the session at creation by
`databaseHooks.session.create.before`. The network round trip is *gone*, not
replaced, and a tampered cookie fails verification instead of being trusted.

Worth being plain that this is a **security improvement, not just a port**: the
old fast path was unverified, and the old slow path sent
`SUPABASE_SERVICE_ROLE_KEY` as a bearer token from the middleware on every admin
page view.

Staleness is the price, and it is split by severity, as §2.6 recommends:

- a **demotion** is visible within one cookie-cache window (5 minutes).
  `syncSessionClaims()` is called by `updateUserRole()` and by block/unblock, so
  the window starts at the change rather than at the user's next sign-in — which
  would otherwise have been up to seven days.
- a **revocation** does not wait at all. `markRevoked()` puts the user on a Redis
  deny-list checked on every `/admin/*` request (~0.2ms), and their sessions are
  deleted. Wired into `role-assignment.ts`'s `setAssignment()` and `brokers.ts`'s
  archive-on-delete path.
- `assertActiveAssignment()` at the action layer still re-reads Postgres on every
  write. Unchanged. Defence in depth.

The two paths that must not fail open:

1. **Cookie present, cache absent or expired.** Not "signed out" (that would
   bounce a working admin to login every five minutes) and not "allowed". It
   falls through to `GET /api/auth/session-context`, which authenticates the
   *visitor* — there is no parameter to tamper with and no service key involved —
   and re-stamps the session so the next request takes the fast path again.
2. **Redis unreachable or unconfigured.** `checkRevoked()` returns `'unknown'`,
   never `'allowed'`, and escalates to the same authoritative lookup. A Redis
   outage degrades to the old (slower) behaviour instead of becoming a revocation
   bypass.

---

## 7. What Phase 2 built

| Artifact | |
|---|---|
| `packages/auth/` | **NEW.** The Better Auth factory, browser client, legacy-password verifier, admin operations, Edge-safe session-cookie reader, revocation deny-list. No dependency on `@Gezalink/api` — transports are injected |
| `packages/api/src/auth-server.ts` | The one constructed instance, importable by the portal and by Phase 3's Fastify service |
| `packages/api/src/auth.ts` | Rewritten. **Identical exported surface** (`getServerSession`, `signOut`), so 97 call sites did not change. `createClient()` removed |
| `packages/api/src/rpc.ts`, `rpc-error.ts` | The RPC bridge and the Postgres-error unwrapper (§1) |
| `packages/api/src/sms.ts` | Plan §6.1, pulled forward. Next-free by contract |
| `packages/api/src/email.ts` | **NEW.** The four auth emails GoTrue used to send (§4) |
| `packages/database/prisma/migrations/20260928120000_better_auth_identity/` | 5 tables, ownership + RLS + grants, and the `auth.users` table→view swap, with in-migration assertions |
| `apps/portal/src/app/api/auth/[...all]/route.ts` | The Better Auth HTTP surface |
| `apps/portal/src/app/api/auth/session-context/route.ts` | The middleware's authoritative fallback |
| `apps/portal/src/app/api/auth/resend-2fa/route.ts` | **NEW.** The 2FA resend, moved server-side (§8) |
| `apps/portal/lib/route-rules.ts` | The extracted route table + 43 tests |
| `scripts/migrate-auth-users.ts` | The cutover import. Dry-run by default, idempotent, gated on reconciliation |
| `infra/scripts/verify-phase2.sh` | The gate. Exit 0 = open. Safe against a populated database (every probe rolls back) |

### The migration is guarded, because it contains `DROP TABLE auth.users`

On the live Supabase project — and on the dev replica, which mirrors it —
`auth.users` is GoTrue's real user table. Dropping it destroys every identity in
the system. So section 3 of the migration is gated on a triple test for "this is a
Phase 1 self-hosted database": no `auth.identities` sibling table, the
`gezalink_owner` role present, and `auth.users` still a base table. On a database
that fails the test it is skipped with a `NOTICE` and the other sections still
apply — which is what Phases 2–8 need, since development happens against the
Supabase-shaped replica while the self-hosted database is the target.

The migration also **asserts its own invariants** before committing: five tables
with RLS on, zero policies, no `anon`/`authenticated` grant, all five owned by
`gezalink_owner`, `auth.users` resolvable. A migration that creates tables but
silently skips the ownership is worse than one that fails, because the downstream
failure is empty result sets rather than errors.

---

## 8. One place the semantics had to be defended by hand

Supabase expressed "send an OTP but do **not** create an account" as
`shouldCreateUser: false` on the call. The plan's §2.7 flags losing it:
*"preserve that semantic or the login form becomes a silent signup form."*

Better Auth has no per-call equivalent. Its `emailOTP` / `phoneNumber` plugins
take one instance-wide `disableSignUp` flag, and it must stay `false` because
marketplace registration legitimately creates accounts through the same plugins.

So the guard moved to the four call sites that need it, as an explicit existence
check before any OTP is sent:

- `startPasswordReset()` (both channels) — the response is uniform whether or not
  anything was sent, which is the anti-enumeration property
- `verifyResetOtp()` (email) — `signInEmailOTP` would otherwise create the account
- `/api/auth/verify-2fa` — the portal's second factor must not be a signup form
- `/api/auth/resend-2fa` — **new route.** The Resend button used to call
  `signInWithOtp({ shouldCreateUser: false })` straight from the browser, which
  was safe because the option told the *server* not to create. Calling
  `authClient.emailOtp.sendVerificationOtp()` from the browser instead would
  expose an endpoint that creates an account for any address typed into it, so the
  resend moved server-side behind the same existence + staff-role gate the login
  route applies.

A related one-line trap, found by the compiler: installing the `emailOTP` plugin
registers `/forget-password/email-otp`, which turns the client's `forgetPassword`
into a **namespace object** (`{ emailOtp }`) rather than a callable. The
link-based flow is `requestPasswordReset`. `authClient.forgetPassword({...})`
type-checks as an error; at runtime it would have been "not a function" in the
forgot-password form.

---

## 9. One regression Phase 2 would have shipped silently

`NotificationBell` subscribed to Supabase Realtime `postgres_changes` on
`in_app_notifications`, filtered by `recipient_id` and authorized by the user's
Supabase JWT (the table has RLS on, one policy, granted to `authenticated`).
Phase 2 removes that JWT. The subscription would have kept "working" and delivered
nothing — a notification bell that never lights up again, with no error anywhere.

Replacing it properly is **Phase 5** (Realtime → SSE), six phases away. The
interim is a 60-second poll of `getInAppNotifications()`, visible-tab only, plus a
refresh on tab focus. Phase 5 deletes the block and the polling with it.

While checking the other two Realtime subscriptions, a pre-existing finding:

| Table | RLS | Policies | Grants to anon/authenticated |
|---|---|---|---|
| `in_app_notifications` | on | 1 | `authenticated` |
| `leads` | on | **0** | **none** |
| `identity_verifications` | on | **0** | **none** |

`LeadsTable` and `VerificationsTable` subscribe to `leads` and
`identity_verifications` — both default-deny with no grant, so **those two
subscriptions have never delivered a row.** The tables refresh on navigation,
which is why nobody noticed. Not fixed here: making them work would be *adding*
functionality, which is Phase 5's call. What *was* fixed is that they no longer
non-null-assert `NEXT_PUBLIC_SUPABASE_*` — Phase 2 makes those variables
removable, and `createBrowserClient(undefined!, undefined!)` throws inside a
`useEffect` and takes the page with it.

---

## 10. Exit criteria

Against the plan's §2.8:

| Criterion | Status |
|---|---|
| Every non-deleted `profiles` row has a `ba_user` row with the **same UUID** | **Verified structurally** — gate section E, both directions, and the gate *closes* when an identity is missing. The real data load has not run (§11) |
| An existing user logs in with their **pre-migration password** (bcrypt verified, then rehashed) | **Verified** — 8 tests, including that the rehash is scoped to the exact legacy hash, that a failed verification does not rehash, and that a failed rehash still returns `true` |
| Google sign-in resolves to the **existing** account, not a duplicate | **Implemented + import-verified** — the import writes `ba_account { providerId: 'google', accountId: <provider uid> }`, which is what Better Auth matches a callback on. Not exercised against Google itself (§11) |
| Phone OTP delivers through SMS Ethiopia / Africa's Talking | **Implemented, not sent** — `sendSms` extracted and wired to the `phoneNumber` plugin; no credentials in this environment (§11) |
| Staff email-OTP 2FA works end to end | **Implemented, not sent** — same reason. The dev no-op logs the code |
| Password reset works end to end | **Implemented** — and the mechanism *changed*: Supabase put a live session in the URL fragment; Better Auth puts a single-use token in the query string. Smaller blast radius for a leaked link, and the page's 1.5s `setTimeout` race is gone |
| `assignment_status='revoked'` blocks `/admin/*` **immediately** (Redis deny-list) | **Implemented** — wired into `setAssignment()` and the broker archive path, with a fail-closed `'unknown'` verdict when Redis is absent |
| All 30+ `ROUTE_RULES` verified per role — table-driven test, one case per rule | **Done** — 43 tests, plus 8 ordering cases and a "no non-staff role reaches anything" sweep |
| `brokers.ts` can still create and invite a broker | **Implemented** — including a real invite flow (create with no credential + a `reset-password:` token + our own email), which is better than `inviteUserByEmail` in one respect: an unaccepted invite leaves an account that cannot be signed into |

---

## 11. Not done, deliberately

**No live third-party delivery was exercised.** Google OAuth, SMS and email all
require credentials this environment does not have. The code paths are implemented
and type-checked; the wires to Google, Africa's Talking and Resend are untested.
Before cutover, run each once against real credentials — they are three of the
nine exit criteria and the only three a gate script cannot assert.

**The data load has not been run**, so gate section E ran against fixtures rather
than the 23 real users. Same deliberate hold as phase-1-findings §6: it needs a
full `pg_dump` of production onto local disk. When you take that decision:

```bash
set -a && . apps/portal/.env && set +a
DATA_DUMP_DIR=~/gezalink-rehearsal infra/scripts/migrate-data.sh
AUTH_EXPORT_DIR=~/gezalink-cutover  infra/scripts/export-auth-users.sh
pnpm migrate:auth-users -- --dir ~/gezalink-cutover            # dry run first
pnpm migrate:auth-users -- --dir ~/gezalink-cutover --apply
infra/scripts/verify-phase2.sh                                  # section E now runs
shred -u ~/gezalink-cutover/*.csv
```

The import *was* exercised end to end against synthetic exports covering every
case the real data contains — a password user, a phone-only user with no email, an
OAuth-only user with no password, and a soft-deleted user — plus a name containing
a comma, to prove the CSV parser handles psql's quoting rather than splitting on
commas. It is idempotent (two runs, no duplicated rows) and the bcrypt hashes
arrive verbatim.

**`schema.prisma` is still not aligned to production.** Unchanged from
phase-1-findings §6. Do not run `prisma migrate dev` against this database.

**`@supabase/ssr` is still a dependency.** Two imports remain, both in the
Realtime components Phase 5 owns (§9). Every auth import is gone.
`@supabase/supabase-js` remains for Storage (Phase 4) and Edge Functions
(Phase 6).

**`pnpm lint` fails on the portal with 5 errors — all pre-existing.** Verified by
stashing this branch's changes and re-running: the same 5 `react-hooks` errors
appear at `HEAD`, in `next-viewing-banner.tsx`, `notifications-list.tsx` and
`schedule-viewing-sheet.tsx`. None is a file Phase 2 touched.

---

## 12. What Phase 3 inherits

**The RPC bridge already exists, for one process.** `packages/api/src/rpc.ts` is
the portal-side half of §3.2. Phase 3's `apps/api` needs the same
`SET LOCAL ROLE` + `set_config` pattern in its request context — reuse this module
rather than writing a second one, and extend it with the typed registry §3.3
describes. Note what it already knows that a fresh implementation would have to
rediscover: the per-argument casts, the set-returning case, and
`extractPgMessage`.

**`SET ROLE` is not optional, and it bites scripts too.** phase-1-findings §1
warned Phases 3 and 7. It also applies to any CLI:
`scripts/migrate-auth-users.ts` failed its first run with *"permission denied for
schema public"* because `gezalink_app` is `NOINHERIT`. It now sets the role as a
**connection startup parameter** (`options: '-c role=service_role'`) rather than
by issuing `SET ROLE` on the `connect` event — same effect, but applied before the
connection is handed out, so nothing can race a query ahead of it.

**The edge Prisma client cannot run under Node.** `packages/database/src/client.ts`
imports `@prisma/client/edge`, whose query compiler is a `.wasm` module Node's ESM
loader cannot instantiate — every model call fails with *"the loaded wasm module
was unexpectedly undefined"*. This is pre-existing and affects `prisma/seed.ts`
equally. CLI scripts must construct a standard client;
`scripts/migrate-auth-users.ts` shows the shape. Phase 7 (portal off Workers) is
the natural place to revisit whether the edge client is still the right default.

**Session claims are a 5-minute-stale copy, and two actions keep them fresh.**
`ba_session.portalRole` / `assignmentStatus` are written by
`databaseHooks.session.create.before` and re-synced by `syncSessionClaims()`. Any
*new* code path that changes `profiles.role` or `assignment_status` must call it
(or `markRevoked()`), or the middleware will not see the change until the session
is recreated. `profiles` remains the source of truth; the action layer re-reads it
on every write.

**`auth.users` is a view, and it is read-only.** Anything that tried to `INSERT`
into it would now fail. Nothing does — but Phase 6 rewrites Edge Functions, and
`send-sms-hook` is the one most likely to be tempted.

**`ba_jwks` is the highest-value row in the database.** It holds the JWT signing
key, encrypted with `BETTER_AUTH_SECRET`. Whoever can read *and* decrypt it can
mint a token for any `sub` and therefore read every table as any user. RLS on, no
policy, `service_role` only — and `BETTER_AUTH_SECRET` should be treated as
Phase 10's most sensitive piece of configuration, ahead of the database password.
