# R5.3: procedures for the checks that need something outside this repo

Written 2026-12-17 for the owner. **Each check stays open until its evidence exists** (R5.3 is `Dec13-Blocked`; nothing here is a pass).
Every procedure names who does it, what it needs, the exact steps, the expected result and what to attach. Staging only, except check 4, which is
a read-only query the owner runs on production.

| # | Check | Who | Needs |
|---|---|---|---|
| 1 | Native Amharic sign-off (C6.5, R6.5) | owner's reviewer | a native speaker |
| 2 | Suspension propagation (C6.1) | owner provides, Claude runs | a staging-only Upstash Redis database |
| 3 | Staff-revoke propagation (C6.3) | same as 2 | same as 2 |
| 4 | Production `_cfg` ACL, read-only | owner or an authorized operator | production shell access |
| 5 | Push on a real device (C5.7) | owner decides, Claude runs | a development build with FCM, and a staging exception to the egress block |

---

## 1. Native Amharic sign-off

**Document:** `docs/nov_30/amharic_review.md` (1,082 lines: every Amharic string v2 added or changed, one table, key / English / Amharic draft / reviewer note).
**Do:** a native speaker reads each row, accepts it or writes the fix in the last column, then fills the **Sign-off** block (line 64: reviewer name and role, date, scope, outcome).
Priorities named in the document: the safety and payments help pages, the "no commission" sentences (must be unambiguous), the `Karta given` line (must never read as "verified"), the money sentences on the plan screen (a Finance reader), and the **terms and privacy text, which need a lawyer, not only a language read**.
**Expected:** every row accepted or fixed; fixes land as a normal commit (`am.json`, the app catalogs and, for the seeded plan rows, a new migration, never an edit of an applied one).
**Evidence:** the filled sign-off block, and the commit that applies the fixes. `verify-v2-stage.sh 6` then prints no Amharic warning (it checks that block).
**Until then:** the stage-6 gate keeps its one WARN. It may stay a warning in `Gate-Passed: 6` only if the owner records that decision in writing.

## 2 and 3. Suspension and staff-revoke propagation

**Why it is open.** `packages/auth/src/revocation.ts`: a suspended or removed member and a *revoked staff role* go on a deny-list in Upstash (`revoked:<profileId>`, 30 days) so the portal's edge proxy refuses them at the next request instead of at the next session-cache expiry (up to 5 minutes). `markRevoked()` **throws** without Upstash, which the console reports as "Saved, but the sign-in gates could not be updated". Staging has no Upstash, so the change is saved but cannot be propagated, and the check cannot be run. (Without the list the proxy falls back to a database read on every `/admin/*` request, so access is still refused; what is untested is the fast path and the success report.)

**Owner provides:** a **new, separate** Upstash Redis database for staging (the free tier is enough) and its REST URL and token. **Never production's**: a test that suspends and reinstates would otherwise touch production's deny-list. The token goes into `/opt/gezalink-staging/infra/env/` as `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (portal and api), by the owner or with their say-so; Claude does not handle the token in chat.
**Then:** restart the staging portal and api (`up -d`, env only, no rebuild needed: the variables are read at runtime).

**Steps, member suspension (C6.1).** Subjects: `r53-seeker2@` (member) and a staging admin.
1. Sign in as the member in one browser; confirm `GET /v1/me/...` is 200 and a write (send a message) is 200.
2. As admin, `/admin/users/<profile id>` → Suspend with a reason. **Expected:** the console reports success without the "gates could not be updated" warning.
3. Deny-list entry: `curl -H "Authorization: Bearer $TOKEN" "$URL/get/revoked:<profile id>"` → `{"result":"1"}`.
4. The member's next request: reads still 200, **writes refused `account_suspended`**; a staff-console URL is refused at the proxy at once (no waiting for the cache).
5. Reinstate. **Expected:** entry gone (`result: null`), the member's writes work again.

**Steps, staff revoke (C6.3).** Subject: a staging moderator with a live session.
1. Moderator is on `/admin/moderation/listings` (200).
2. Admin `/admin/staff` → revoke the role. **Expected:** success without the warning; `revoked:<id>` = 1.
3. The moderator's **very next** request to any `/admin/*` URL is refused (redirect or 403), not after the 5-minute cache.
4. Grant the role back; the entry is removed and access returns (the live session is re-stamped).

**Evidence:** the two console screenshots (success, no warning), the Upstash `GET` outputs before and after, the refused requests with their timestamps. Claude records them in `docs/nov_30/stage_6_gate/` and links them from the R5.3 record.

## 4. The production `_cfg` ACL, read-only

**Why.** The F2 defect existed because production's function privileges differ from a CI-built database's. The fix (migration `20261223100000_v2_cfg_member_execute`) is on staging; the test that pins the rest is `function-acl.db.test.ts`. This asks production whether any *other* function is closed to members. **It reads the catalog only; it changes nothing.** Run it before the R5.6 window, as an operator with production access:

```sh
docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink -At -c "
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
  and not has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1"
```

**Expected:** exactly these eight, the ones `function-acl.db.test.ts` pins as internal-only:
`_normalize_phone`, `_profile_active`, `_profile_verified_contacts`, `_require_staff`, `notify_saved_search_matches`, `_transition_listing`, `_transition_listings`, `_transition_verification`.
`_cfg` is expected to appear **before** the window's migration (that is F2: its ACL was `{gezalink_owner, service_role}` on production) and to be gone from the list **after** it. Any name beyond `_cfg` and the eight is a new finding: stop and report it before the window. (This query has not been run against production; the expectation comes from the F2 investigation and the pinned test.)
**Evidence:** the command's output, with the date, pasted into `docs/dec_13/r5_3_rerun2.md` §6.

## 5. Push on a real device (C5.7)

**Why it is open.** Three independent blockers, none of which Claude may remove alone:
1. **Staging blocks the push gateway on purpose.** `infra/docker-compose.staging.override.yml` (`x-no-egress`) maps `exp.host` to `0.0.0.0` inside api, portal and scheduler, because `sendExpoPush` has no kill switch and a staging database may hold real device tokens. A real push needs a deliberate staging-only exception *and* first a check that staging holds no token of a real person (`select count(*) from push_tokens` on staging, and who owns them).
2. **Expo Go cannot receive remote push on Android** (removed since SDK 53). It needs a development build (`marketplace-app/eas.json`, profile `development`) with FCM credentials attached to the Expo project, which is the owner's Expo/Firebase account. There is no Android SDK on this machine, so a local build means downloading about 3 to 4 GB; an EAS cloud build needs the owner's Expo login. Both are the owner's call.
3. A device token for a staging test account, produced by that build.

**Then (Claude runs):** sign in as the seeker on the phone with that build, allow notifications, background the app; from the browser as the lister send a message; **expected:** the `message.push` row in `job_outbox` is `done`, a `notification_logs` row for channel `push` is `sent`, and the notification appears on the phone within the debounce (the thread is not open, so no 2-minute suppression applies). Tap it: it opens `/inbox/<id>`.
**Evidence:** the two rows, a photo of the notification, the time stamps. **Remove the egress exception afterwards.**
