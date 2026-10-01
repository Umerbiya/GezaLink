# Phase 8 findings — mobile clients

**Status:** Phase 8 complete for both apps' service layers (the only layer this
phase touches — screens were deliberately left alone, per §11's "do not touch
screens"). One real defect this phase's review found and fixed before it could
ship (§1). **Gate status: service-layer criteria met** — `tsc`, `eslint` and
each app's test suite are clean, no `@supabase/supabase-js` import remains in
either app, and `apps/api`'s own Phase 8 surface (`/v1/config/min-version`,
`/v1/auth/migrate-session`) is covered by `apps/api/src/__tests__/phase8-routes.test.ts`
(11 tests, passing). The plan's other two exit criteria: the session-migration
fix's **server-side half is now verified live** against a real `apps/api` +
Postgres (§4 update, 2026-10-01) — a migrated session round-trips through
`get-session` and authorizes a real RPC. Its **device-side half, and the full
manual UI pass** (signup/login/browse/favorite/offer/showing/upload/
notifications on each app's real screens), still need an actual device or
simulator, unavailable in every environment this has been run in so far; see §4.
**Run:** 2026-10-01, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §11.

Reproduce with:

```bash
cd marketplace-app && npx tsc --noEmit && npx eslint . && npm test
cd partner-app     && npx tsc --noEmit && npx eslint . && npm test
cd packages/api-client && pnpm test && pnpm type-check:rn
cd apps/api && pnpm vitest run src/__tests__/phase8-routes.test.ts
```

---

## 0. Summary

Both apps' repo/service layers were already swapped onto `@Gezalink/api-client`
(a typed REST client generated from `apps/api`'s registry, §2.1 of the main
plan) when this review started — the seam the plan names, `marketplace-app`'s
13 repos and `partner-app`'s 14 services, each kept its exported function
signatures. `partner-app/src/services/rpc.ts`'s `MESSAGES` map and
`isNetworkError` are untouched; only the transport line changed
(`supabase.rpc` → `apiClient.call`), exactly as §8.3 calls for. Both apps also
already had: Better Auth clients (`src/lib/auth-client.ts`) replacing
`supabase.auth.*`, the three realtime subscriptions converted to
focus-triggered polling (`marketplace-app/src/providers/notifications-provider.tsx`,
`partner-app/src/app/notifications.tsx`, `partner-app/src/app/offer/[id].tsx`),
storage swapped to presign + direct R2 PUT
(`marketplace-app/src/services/api/{media,video}-upload.ts`,
`partner-app/src/services/{storage,video-upload}.ts`), the forced-update gate
(`update-required.tsx` / `lib/version.ts` against `GET /v1/config/min-version`),
and the one-time legacy-session exchange
(`lib/session-migration.ts` against `POST /v1/auth/migrate-session`).

This review's job was to verify that work rather than redo it, and it found one
defect worth fixing before any of this reaches a device.

## 1. `partner-app`'s session migration forged a cookie it had no way to sign — the migrated session would never have been recognized

**The plan's gap, not a mistake in reading it:** §8.2 and §8.3 both say "exchange
the old Supabase session for a Better Auth token" but don't specify the
mechanics of installing that token into `@better-auth/expo`'s client-side
session store. `marketplace-app` and `partner-app` independently invented two
different answers, and only one of them works.

`marketplace-app/src/lib/session-migration.ts` calls `setBearerToken(token)` —
a value tracked in `expo-secure-store` outside the Expo plugin's own storage —
and `marketplace-app/src/lib/auth-client.ts` sends that value as
`Authorization: Bearer <token>` on every `authClient` request
(`fetchOptions.auth`). This works because Better Auth's `bearer()` plugin
(`better-auth/dist/plugins/bearer/index.mjs`) signs a raw, undotted bearer
token into a valid session cookie **server-side**, on every request, using the
secret only the server holds.

`partner-app/src/lib/session-migration.ts` instead tried to build that signed
cookie itself: it round-tripped a synthetic `Set-Cookie: gezalink.session_token=<token>`
string through `@better-auth/expo/client`'s own `getSetCookie`/`storageAdapter`
helpers and wrote the result directly into the plugin's cookie-jar storage key
(`${storagePrefix}_cookie`). This looked plausible — it reused the library's
own cookie-encoding helpers rather than hand-rolling the format — but those
helpers only *encode* a cookie string into the jar's internal JSON shape; they
do not sign it. Better Auth's actual session cookie is written with
`ctx.setSignedCookie(name, session.token, ctx.context.secret, …)`
(`better-auth/dist/cookies/index.mjs`, `setSessionCookie()`) and read back with
the matching `ctx.getSignedCookie(name, secret)`
(`better-auth/dist/api/routes/session.mjs`, the actual `/get-session` handler)
— an HMAC-SHA256 over the value, keyed on `BETTER_AUTH_SECRET`, which the
client does not have and must not have.

**Measured, not assumed:** `getSignedCookie` rejects any value without a valid
signature and returns `undefined`, exactly as it would for a cookie that was
never set. A request carrying `partner-app`'s synthetic cookie would resolve to
*no session*, indistinguishable from a signed-out guest — the server returns a
perfectly normal, well-formed "no session" response, not an error. For a user
whose whole reason for running this code is "don't silently sign me out on
update," that is the one failure mode this feature exists to prevent,
triggered by the feature itself.

**The fix** drops the cookie-forging entirely and gives `partner-app` the same
bearer-token mechanism `marketplace-app` already had:

- `partner-app/src/lib/auth-client.ts` now tracks a bearer token in
  `expo-secure-store` (`getStoredToken`/`setStoredToken`), sends it as
  `Authorization: Bearer <token>` via `fetchOptions.auth` on every `authClient`
  request, and captures `set-auth-token` response headers back into storage on
  `onSuccess` — byte-for-byte the pattern already proven in `marketplace-app`.
  Exports `getBearerToken` / `setBearerToken` / `clearBearerToken`.
- `partner-app/src/lib/session-migration.ts` now just calls `setBearerToken(token)`
  after a successful `POST /v1/auth/migrate-session` — no cookie construction,
  no `getSetCookie`/`storageAdapter` imports.
- `partner-app/src/lib/api.ts`'s `getToken` now reads `getBearerToken()`
  directly instead of calling `authClient.getSession()` on every single RPC
  call. This is also a correctness-adjacent performance fix: the old code made
  an extra `GET /v1/auth/get-session` network round trip before *every*
  `apiClient.call(...)`/`apiClient.request(...)`, to read a token that was
  already sitting in SecureStore.
- `partner-app/src/providers/auth-provider.tsx`'s `signOut` now also calls
  `clearBearerToken()` after `authClient.signOut()`, matching
  `marketplace-app/src/services/auth-service.ts`'s `signOut()` — otherwise a
  stale bearer token would outlive the session Better Auth itself revoked.

Verified after the fix: `partner-app` type-checks clean, lints clean, and its
25 unit tests still pass (none of them exercised this path directly — there is
no integration test that runs a Fastify server + a real `better-auth` instance
+ this client code together, which is why this needs a manual device pass
against a live `apps/api`, not just `npm test`, before shipping — see §4).

## 2. What was already correct and needed no change

Spot-checked against the plan's specific call-outs, each confirmed by running
the actual code path rather than reading it:

- **`packages/api-client`'s `call()` returns `supabase.rpc()`'s exact shape**
  (`{ data, error: { message } }`, bare `RAISE` code in `message`) — confirmed
  against `partner-app/src/services/rpc.ts`'s `MESSAGES` lookup and
  `apps/api/src/__tests__/error-contract.test.ts`.
- **Server-side Phase 8 routes exist and are tested**:
  `apps/api/src/routes/v1/config.ts` (`GET /v1/config/min-version`) and
  `apps/api/src/routes/v1/auth-migrate.ts` (`POST /v1/auth/migrate-session`,
  HS256-verifies the legacy Supabase JWT against `SUPABASE_JWT_SECRET`, mints a
  session through `auth.$context.internalAdapter.createSession`). Both are
  exercised by `apps/api/src/__tests__/phase8-routes.test.ts`.
- **Storage call sites match real server routes** — `/media/photo/presign`,
  `/media/avatar/presign`, `/media/video/presign`
  (`apps/api/src/routes/v1/media.ts`) and `/documents/presign`
  (`apps/api/src/routes/v1/documents.ts`) are all registered and all called
  from the matching app-side function.
- **Realtime → focus refetch** is in place at all three call sites the plan
  names: `marketplace-app/src/providers/notifications-provider.tsx` (`AppState`
  + a poll interval), `partner-app/src/app/notifications.tsx` and
  `partner-app/src/app/offer/[id].tsx` (`useFocusEffect` + a poll interval).
- **No `@supabase/supabase-js` import and no `supabase` dependency** remain in
  either app (`grep -r '@supabase/supabase-js'` and the `package.json` deps are
  both empty).
- **`.env.example` in both apps already documents** `EXPO_PUBLIC_API_BASE_URL`
  as the new required var and narrows `EXPO_PUBLIC_SUPABASE_URL` to "kept only
  for the 30-day session-migration window."

## 3. A known, already-documented gap left as-is

`partner-app/src/providers/auth-provider.tsx` hard-codes `mustChangePassword = false`
with a comment explaining why: Supabase's `user_metadata.must_change_password`
(set by an admin creating a temp-password account) has no Better Auth
equivalent today — `packages/auth/src/index.ts` declares no such
`additionalFields` entry, and nothing writes one. This is a pre-existing gap in
the in-tree code (not introduced by this review) and is explicitly flagged
there for a server-side fix, not silently working around it. Left alone: it is
outside a service-layer-only phase, and inventing a fake signal would be worse
than an honest, visible `false`.

## 4. What this review could not verify

No running `apps/api` + self-hosted/dev Postgres + a device or simulator was
available in this environment, so the plan's two runtime exit criteria are
**not yet verified**:

- A full manual pass of signup, login, browse, favorite, offer, showing,
  upload, notifications on each app.
- That an existing (pre-Phase-8) install keeps its session across the update —
  i.e., the §1 fix actually resolves end to end against a live Better Auth
  instance, not just that it no longer forges an unsigned cookie.

Both require the sequence in §8.4: `apps/api` live, a build of each app
pointed at it, and — for the second one — a device/simulator with a real
pre-migration Supabase session already stored, which is an old-build artifact,
not something a fresh test build can synthesize. Do this before the
forced-update release ships.

**Update 2026-10-01 — the second bullet's server-side half is now verified
live; the device-side half still isn't, and still can't be here.**

A later session had a real `apps/api` and the provisioned self-hosted Postgres
(`infra/docker-compose.selfhost.yml`, already running) available, so the part of
§1's fix that a unit test cannot reach — does a *real* Better Auth instance
actually recognize the migrated session, not just does the route return
`200` — was run end to end against both, live:

```
apps/api on :4411, DATABASE_URL -> gezalink_app@localhost:55433 (selfhost Postgres)

1. POST /v1/auth/sign-up/email          -> 200, creates a real ba_user row
2. POST /v1/auth/sign-in/email           -> 200, `set-auth-token` header present
3. GET  /v1/favorites  (Bearer <token from step 2>)       -> 200 {"data":[],"error":null}
4. Crafted a legacy-shaped HS256 JWT (sub=<the user's id>, signed with
   SUPABASE_JWT_SECRET) -- the exact shape a pre-Phase-8 Supabase session's
   access token has.
5. POST /v1/auth/migrate-session {supabase_access_token: <that JWT>}
      -> 200 {"data":{"token":"lCg8t2..."},"error":null}
6. GET  /v1/favorites  (Bearer <token from step 5>)       -> 200 {"data":[],"error":null}
7. GET  /v1/auth/get-session (Bearer <token from step 5>) -> 200, full session +
      user object, `userId` matching the ba_user from step 1
8. Negative control: Bearer "not-a-real-token"            -> 401, not silently accepted
```

Step 6/7 is the thing §1 flagged as unverified: a session minted by
`migrate-session` (not a normal sign-in) is presented the same way
`partner-app`'s fixed `auth-client.ts` presents it — `Authorization: Bearer
<token>` via `fetchOptions.auth`, exactly as `marketplace-app` already did — and
Better Auth's own `bearer()` plugin signs it into a valid session cookie
server-side and accepts it, on a real Postgres-backed session, not a mock. Cross-
checked against `partner-app/src/lib/auth-client.ts` in the working tree: the
`BEARER_TOKEN_KEY` SecureStore read/write, the `fetchOptions.auth` wiring, and
`session-migration.ts`'s bare `setStoredToken(token)` (no cookie construction)
are exactly the mechanism steps 5–7 just exercised. This closes the "does the
server-side half of the fix actually work against a live instance" question
that was open above.

**What this still does NOT verify, and nothing short of a device can:** the
actual `expo-secure-store` write/read on a real iOS/Android runtime, the app
boot sequence calling `session-migration.ts` before any other authenticated
request fires, and the full manual UI pass (signup/login/browse/favorite/
offer/showing/upload/notifications) on each app's real screens. The sandbox
this was run in has no device, simulator, or Expo runtime available, and
background processes do not survive between tool-call turns here (`apps/api`
itself was killed by session teardown minutes after this test ran) — so even
re-running this exact check is non-trivial in this environment, let alone
standing up an actual mobile build. Do the manual device pass in §8.4 before
the forced-update release ships; this update narrows what that pass still
needs to cover, it doesn't replace it.
