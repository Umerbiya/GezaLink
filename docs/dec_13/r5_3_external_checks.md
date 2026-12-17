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

### 5a. What exactly I need you to approve for push (decision requested; nothing below has been done)

**Pre-check done (read only, 2026-12-17):** staging's `device_push_tokens` holds **0 rows** (the anonymizer deletes the table, `infra/scripts/anonymize-dump.sql` line 169, and the count confirms it). So opening the gateway could only ever reach the one token the test phone registers. SMS and e-mail gateways stay blocked either way (`api.africastalking.com`, `smsethiopia.et`, `api.resend.com` are separate lines).

1. **Staging egress exception (a change on `gezalink-staging-*` only).**
   - Edit `/opt/gezalink-staging/infra/docker-compose.staging.override.yml`, anchor `x-no-egress`: comment out the single line `- "exp.host:0.0.0.0"`.
   - Recreate the three services that carry the anchor: `$DC up -d --no-deps api scheduler portal` (`$DC` as in the runbook; env and compose only, no rebuild).
   - Verify: `docker exec gezalink-staging-api-1 getent hosts exp.host` no longer prints `0.0.0.0`.
   - **Revert at the end of the test, the same way** (restore the line, recreate, verify `getent` prints `0.0.0.0` again) and write the two timestamps in the evidence.
2. **A development build of the app for the test phone.** Two ways; both need something only you have:
   - **EAS cloud build** (`eas build -p android --profile development`): needs you signed in to the Expo account that owns project `9718b32d-e600-40db-9b43-747afd019154`, run by you (I do not type account passwords), or an Expo access token you give me for this one build.
   - **Local build** (`./gradlew assembleDebug` in `marketplace-app/android`, the folder is committed): needs the **Android SDK** (command-line tools, a platform, build-tools, about 3 to 4 GB from `dl.google.com`) and Gradle's dependencies (about 1 GB from Maven Central and Google). That is a download, so I ask first. The JDK on this machine is 21.
   - **Either way:** a Firebase project with an Android app whose package is `com.Gezalink.app`, its **`google-services.json`** (placed at `marketplace-app/android/app/`, not committed), and the **FCM v1 service-account key uploaded to Expo** for this project (`eas credentials`), or Expo's push service cannot deliver to the device. Without Firebase there is no way to get an Android device token, so this is the real blocker.
   - **The build must point at staging.** `eas.json`'s `development` profile still names the retired Cloudflare worker and `cdn.dangts.et`; the build needs `EXPO_PUBLIC_API_BASE_URL=https://api.staging.gezalink.et`, `EXPO_PUBLIC_MEDIA_CDN_BASE=https://cdn-staging.gezalink.et`, `EXPO_PUBLIC_WEB_BASE_URL=https://staging.gezalink.et` set for the build, not committed.
   - The phone already has an older `com.Gezalink.app` 1.0.0; the new build has the same package, so that one must be uninstalled first (it is not used in this test), or the build gets a debug `applicationIdSuffix`. Your phone, your call.
3. **Then I run** the test of section 5 and the revert of step 1.

### 5b. The exact egress change, for the owner's review (prepared 2026-12-17; **not applied**)

The owner approved the staging push setup **in principle, subject to reviewing this exact change**. Run nothing below until you say so.

**The change** (one line, in `/opt/gezalink-staging/infra/docker-compose.staging.override.yml`, anchor `x-no-egress`):

```diff
 x-no-egress: &no_egress
-  - "exp.host:0.0.0.0"              # Expo push (packages/api/src/push.ts)
+  # - "exp.host:0.0.0.0"   # OPEN for the C5.7 push test; `staging-push-egress.sh close` restores it
   - "api.africastalking.com:0.0.0.0" # SMS_PROVIDER=africastalking
   - "smsethiopia.et:0.0.0.0"        # SMS_PROVIDER=smsethiopia
   - "api.resend.com:0.0.0.0"        # EMAIL_PROVIDER=resend (staging uses smtp -> mailpit)
```

It is applied and reverted by `docs/dec_13/r5_3_rerun2/harness/staging-push-egress.sh open|close|status` (written, syntax-checked, `status` run read only: the line is active and the api container resolves `exp.host` to `0.0.0.0`). `open` backs the file up to `<file>.before-push`, edits the one line, checks that compose still parses and recreates `api`, `scheduler` and `portal` of the **`gezalink-staging`** project with `up -d --no-build --no-deps` (env and compose only, no rebuild, about a minute with two api replicas). `close` restores the backup, recreates the same three, and exits non-zero unless `getent hosts exp.host` prints `0.0.0.0` again.

| | |
|---|---|
| **Destination and port** | `exp.host`, TCP **443** (HTTPS). The one request the code makes is `POST https://exp.host/--/api/v2/push/send` (`packages/api/src/push.ts`, `EXPO_PUSH_ENDPOINT`). Expo then calls Google's FCM from its own servers; staging makes no connection to Google |
| **What leaves staging** | per push: the recipient's Expo token, the title and body (for a message: the sender's display name, the listing title and up to 300 characters of the message text), and a `data` object with the link. No phone number, e-mail address or password. The senders and text are the staging test accounts' |
| **Who can receive it** | only a device whose token is in `device_push_tokens`. That table has **0 rows** on staging (the anonymizer deletes it) and would hold the one token of the test phone. Recheck the count before `open` and after the test, and list the owners of any row |
| **What stays blocked** | SMS (`api.africastalking.com`, `smsethiopia.et`) and e-mail (`api.resend.com`) are other lines of the same list and are not touched; staging still sends mail to Mailpit only |
| **Security impact** | api, scheduler and portal of staging may open outbound HTTPS to one hostname for the length of the test (planned: under an hour). The risk is a real person's device token reaching staging in that window; with 0 rows now, the only token that should appear is the test phone's, and the count and owner check above would show anything else |
| **Staging only, because** | the file edited lives in `/opt/gezalink-staging`, which is not a git checkout and which production never reads; production is project `gezalink-prod`, built from `/opt/gezalink-deploy` with `docker-compose.traefik.override.yml`; every compose call in the script is `-p gezalink-staging`; the script has no command that names `gezalink-prod`. Production's `getent hosts exp.host` is not touched |
| **Rollback** | `staging-push-egress.sh close`. By hand: `cd /opt/gezalink-staging && cp -p infra/docker-compose.staging.override.yml.before-push infra/docker-compose.staging.override.yml && docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml up -d --no-build --no-deps api scheduler portal`, then `docker exec gezalink-staging-api-1 getent hosts exp.host` must print `0.0.0.0` |
| **Evidence kept** | the `open` and `close` timestamps, the `getent` output of both, the token count before and after |

**Credentials: how they are handled (the owner's conditions).**
1. **A dedicated staging Firebase project** (for example `gezalink-staging`), created by you in your Google account, with one Android app. Never the production Firebase project and never a production key. The app id is `com.Gezalink.app` as the repo has it today; a separate Firebase project can register the same id. Because the phone already has the old `com.Gezalink.app` 1.0.0, either uninstall it (your phone) or let me add an `APP_VARIANT` switch in `marketplace-app` that gives the staging build the id `com.Gezalink.app.staging` (a small code change to `app.json`'s config, which I would propose as its own reviewed commit; it also lets both apps coexist). Your choice.
2. **`google-services.json`** from that project: kept out of Git (`git check-ignore` confirms `marketplace-app/android/app/google-services.json` is ignored by the `/android` rule). Preferred: an EAS environment variable of type *file*, visibility *secret* (`eas env:create`), so the file is on Expo's build machine and never on this one. Alternative: copy it into the ignored path yourself.
3. **The FCM v1 service-account key** is uploaded by **you** to Expo with `eas credentials` (Android, "Google Service Account Key for Push Notifications (FCM V1)"). It is never pasted into this chat, never given to me, never committed. After the test, delete the key in Firebase (or the whole staging project) and remove it from Expo.
4. **The build**: you run `eas build -p android --profile development` signed in as yourself, with the three staging values (`EXPO_PUBLIC_API_BASE_URL=https://api.staging.gezalink.et`, `EXPO_PUBLIC_MEDIA_CDN_BASE=https://cdn-staging.gezalink.et`, `EXPO_PUBLIC_WEB_BASE_URL=https://staging.gezalink.et`) set for that build only, not written to `eas.json` (its `development` profile still names the retired worker). If you would rather I run it, an Expo access token with the narrowest scope, in my environment for that one build and revoked afterwards. A local Gradle build needs the Android SDK download (about 3 to 4 GB), which I ask for separately.
5. Expo's push endpoint is called **without** an access token by this code, so nothing in the repo or the staging env holds an Expo secret.

**When you approve, in order:** you create the Firebase project, the `google-services.json` and the Expo upload; the build exists; you tell me the phone is ready; I check `device_push_tokens` (0), run `open`, run the C5.7 test (section 5), record the evidence, run `close`, and confirm the blocked state. Until then the gateway stays blocked.

### 6. Resuming the phone checks (needs one action from you)

**Update 2026-12-17: the phone was authorised and the checks ran; results are in `r5_3_rerun2.md` Addendum C (C5.1 passed with a polling-latency finding, the offline queue failed and was fixed, C4.7(c) passed, C6.7 walked). Push (C5.7) is still not run.** The text below is the original plan.

**Original blocker:** `adb devices` showed `R8YX81NWVTE unauthorized`. Unlock the phone and accept **"Allow USB debugging?"** (tick "Always allow from this computer"); if no prompt appears, unplug and replug the cable, or Settings → Developer options → Revoke USB debugging authorizations, then replug. I cannot accept it for you.

**Then (staging only, same setup as before):** `cd marketplace-app`, a git-ignored `.env.local` with the three staging `EXPO_PUBLIC_*` values, `EXPO_OFFLINE=1 npx expo start --localhost --clear`, `adb reverse tcp:8081 tcp:8081`, open the project in Expo Go. Sign-in as `r53-seeker2` works (its phone number is set on staging). The second device is the desktop browser as `r53-lister2`.

| Check | Steps | Expected | Evidence |
|---|---|---|---|
| C5.1 two-device messaging | seeker on the phone opens the R53 thread; each side sends a text; lister sends a photo; seeker sends a photo (this needs a test image on the phone: I would `adb push` one to `/sdcard/Pictures/` and **ask before accepting any Android permission dialog**) | each message appears on the other device within the F3 limits, once, in order, with the photo shown | screenshots (`adb exec-out screencap -p`), `logcat` excerpt, the `messages` rows by `client_id` |
| Offline queue | on the phone turn on airplane mode (a **setting on your phone**: I ask before I toggle it), send two messages, turn it off | both go out after reconnect, in order, **each stored once** (`select client_id, count(*) ... group by 1` shows 1) | the queue screenshot, the two rows |
| C4.7(c) Premium strip and Featured | needs two live listings on staging with a live boost (buy or grant on staging as admin, a staging action) | the strip is labelled and sits above the organic results on page 1; Featured shows on Home; neither says "verified" | screenshots on the phone and the same search on the web |
| C0.6 | the app against staging for the walk in C0.6 of the runbook | as written there | screenshots |
| C6.7 parity | every row of the checklist in `docs/nov_30/stage_6_status.md`, web against phone | each row marked same or listed as a difference | the filled table |

The first row is a latency check too: it adds a phone-side number to F3's "recipient display" diagnostic, but **it does not replace the original criterion**.
