# R5.3, second rerun: defect fixes, device testing and disk review (2026-12-17)

**Status: R5.3 stays `Dec13-Blocked`. No `Dec13-Done` / Gate-Passed commit is made, nothing is pushed, production was not touched, and R5.6 has not started.**
This is the report the owner asked for in "R5.3 Completion Authorization" (sections A to F). It does not replace `r5_3_rerun.md`; it
continues it. Evidence is in `docs/dec_13/r5_3_rerun2/` (listed at the end). Every time is UTC. All work was on `gezalink-staging-*`,
on the workstation, or in throwaway local databases.

## 1. Recommendation

**Do not release yet, and do not mark R5.3 passed.** Three defects were fixed and verified (the planner test, the F3 CORS fix in a signed-in
browser, the app-side message-latency fan-out). One mandatory criterion is **not demonstrated**: F3's "median send-to-display at most 2 s and no run over 5 s" was
not met on the final build under the conditions the criterion was written for, and the last measurement was spoiled by the workstation's network path
(section 3). The on-device checks could not be completed because the phone's ADB authorisation lapsed. The external checks (Amharic, Upstash
propagation, production ACL, real-device push) still have no evidence. The disk is a production risk (section 6) and the owner has said they handle it.

## 2. Check table

| # | Check | Result | Evidence |
|---|---|---|---|
| A1 | F3 latency: root cause found and app-side cause fixed | **Fixed, criterion not demonstrated** (section 3) | `bench/`, commits `0e39a7f`, `57d0c69`, `f59b48e`, part-4 commit |
| A2 | Intermittent stage-4 planner test: root cause, fix, repeats | **Passed** (section 4) | `planner/` |
| A3 | F3 CORS fix in a real signed-in browser | **Passed** | `gates/chat-check-final.txt` |
| A4 | Production plan rebuilds both the API and the portal image | **Passed** (already in B.10 amendment 1; restated in section 7) | `release_runbook.md` B.10 |
| B | Android device: ADB, install, sign-in, member flows | **Partly done**, then **blocked** (section 5) | `r5_3_rerun2/` notes below |
| C1 | Full suites, forced (`pnpm turbo run ... --force`, no cache) | **Passed**: type-check 9/9, lint 6/6 (0 errors, 77 warnings, all pre-existing), tests: portal 771, api-client 234, core-sdk 323, auth 37, database 23, scheduler 15, api-server 525 (53 skipped: need a database), api 2,698 (1,178 skipped: database-backed). The skipped ones ran for real in the stage 4, 5 and 6 gates against a throwaway Postgres 17 (1,167 db tests in the stage-4 loop). The legacy sweep: no new hits | `gates/root-*.txt` |
| C2 | Stage 4, 5 and 6 verification on the final tree | **Passed**: 52/19, 51/19, 39 (1 expected WARN: Amharic sign-off)/19, 0 failed | `gates/v2-stage-{4,5,6}.txt` |
| C3 | Traefik listing-gate regression | **Passed**, every check (live 200, removed 410, unknown 404 en and am, noindex, in-container 404) | `gates/listing-gate-final.txt` |
| C4 | Migration checksums and rehearsal | **Passed**, with one explained difference (section 8) | `gates/staging-migrations-final.txt` |
| C5 | Signed-in browser messaging verification | **Passed** (send 200, event received, shown, no CSP or CORS error) | `gates/chat-check-final.txt` |
| C6 | Accessibility (axe, WCAG 2.0 and 2.1 A and AA) | **Passed with one finding** (section 8) | `gates/axe-am.json`, the earlier `/en` run in `r5_3_rerun.md` |
| C7 | Mobile checks | **Not done** (section 5) | |
| D | Disk investigation (read only) | **Done**, cleanup plan awaits approval (section 6) | |
| E | Amharic sign-off; Upstash suspension and staff-revoke; production `_cfg` ACL; real push | **Open**, procedures written | `r5_3_external_checks.md` |

## 3. F3: why messages were slow, what changed, what is still not proven

**Historical measurements (kept):** the earlier session recorded 7.7, 4.0, 10.5 and 7.4 s from send to display, at a host load of 8 to 10.

**Findings from this session.**

1. **The server is fast.** The send handler measured p50 95 ms, p95 253 ms, over 60 sends from the host (p50 135 to 171 ms, p95 214 to 254 ms with the
   public round trip included), with or without a subscriber on the thread. Commit `fsync` p50 0.07 ms. No cgroup throttling, no OOM, `/health` has no stalls.
   The event is published on commit and nothing in the send path waits for subscribers.
2. **The app was the dominant cost.** One message event caused about nine Server Action calls (four refetches, then `markRead`, then four more), and Next.js runs
   Server Actions one at a time, in call order. The message the user was waiting for sat behind the others. With the original build, 3 to 4 sequential
   refetches ran 0.8 to 2.9 s after each event (N=10: send to display p50 3523 ms, p95 and max 6910 ms).
3. **The workstation's path to the VPS is intermittently lossy.** TCP connect to `api.staging.gezalink.et` ranged 0.1 s to 2.3 s, TLS up to 18 s, and some
   sends hit a 10 s connect timeout, while Cloudflare (about 80 ms) and Google (about 90 ms) from the same machine were fine. The VPS reports 80,721
   retransmitted segments and 16,680 SYN retransmits since boot (13 days); NIC error and drop counters are 0, conntrack is at 25 of 262,144. I could not
   find a cause on either end (no tunnel or VPN interface on the workstation; the path is Wi-Fi to a home router). It is real, it comes and goes, and it
   inflates "send to display" by whatever the sender's request waits.

**Fix (four commits, `Phase-Reopen: S5.6`, tests written first).** `refreshInbox` in `apps/portal/lib/inbox.ts`: an inbox event refetches the open thread's messages **alone and
first**; `markRead` no longer refetches messages; the remaining housekeeping (thread list, header, unread) waits until the thread has been quiet for 8 s, and
the unread badge is cleared at once when the person has the thread open. `apps/portal/lib/inbox-refresh.test.ts` has six tests.

**Measurements (signed-in headless Chrome as the lister, the seeker sends; staging; "local" sends from this workstation, "host" sends from the VPS).**

| Build | Mode | Host load | send to display p50 / p95 / max | commit to display p50 / max |
|---|---|---|---|---|
| Original | local, N=10 | 2.2 to 3.3 | 3523 / 6910 / 6910 ms | n/a |
| Part 1 | host | 3.7 to 5.2 | 1149 / 4508 / 4508 | 553 / 3007 |
| Part 2 | host | 3.7 to 5.2 | 838 / 1869 / 1869 | 552 / 1528 |
| Part 2 | local | 4 to 6 | 3000 / 4840 / 4840 | n/a |
| Part 3 | host | 3.6 to 6.1 | 638 / n/a / 3095 | 497 / 2341 |
| Part 3, 30 runs | local | 1.3 to 3.3 | **1971 / 5292 / 5585** (3 of 30 over 5 s) | 630 / 2770 (max 3356) |
| Part 4 (final), batches 1 and 2 | local | 1.6 to 5.0 | **not usable**, see below | |

**Part 4 (the final build) is not demonstrated.** Of 20 sends in the first two batches, 4 never left the workstation (10 s connect timeouts) and the
others carried 1.5 s to 19 s of request time; batch 1's nine good runs gave send to display p50 4073 ms with a recipient-side commit to display p50 of 1479 ms,
while the machine's connect times were above 1 s. Batch 3 and the host-mode batch were killed by the 400 s per-batch timeout when the path stalled, and wrote no
results (`bench-v4-host.json` is empty). I did not rerun until it passed. **The agreed criterion is therefore not demonstrated on the final build, and F3 is not marked
passed.** What the data does show: on the recipient side, the time from the message being committed to it being on screen was about 0.5 to 0.65 s at the median
for parts 2 and 3 (host and local), against about 1.5 to 3.5 s before; the long tails that remain track the sender's request time and the host load, not the app.

**Decision for the owner.** The criterion as written includes the sender's own network leg, which this workstation cannot control. Either (a) accept the
recipient-side measure (commit to display, median at most 1 s and none over 5 s) as the criterion, which part 3 met on the host-mode batch (median 497 ms, max 2.3 s) but I have not
re-run on part 4 with a healthy path; or (b) rerun the original criterion from a machine with a clean path to the VPS. I did not redefine it.

## 4. The intermittent stage-4 planner test

**Test:** `packages/api/src/__tests__/performance-reliability.db.test.ts`, "Recommended, Newest and the price sorts each have their index".

**Root cause.** It asserts which index PostgreSQL's cost-based planner picks, on a `listings` table whose statistics depend on whatever other tests committed.
The rows differ from run to run, so the planner's costs differ. Captured failing plan (`planner/failing-plan-captured.txt`): on an empty or never-analyzed table the Newest query
was planned as a Sort over `listings_live_rank_idx` instead of `listings_live_published_idx` (costs 8.15 against 8.17, a tie). With about 60 analysed rows, the first query
switched to a bitmap scan of `listings_property_type_purpose_idx`. The indexes were fine; the test depended on the data.

**Reproduced** by looping the full db suite on a scratch database: the old test failed on run 2 of 8, and with 60 committed rows, analysed or not.

**Fix (`2bfb3cd`, `Phase-Reopen: S7.2`).** The test now inserts 4,000 mixed-status listings inside its own rolled-back transaction and runs `ANALYZE` before it plans, so the planner
sees realistic statistics regardless of what else ran. **The four assertions are unchanged.**

**Verified.** The new test passed in 5 table states (empty, never analysed, 60 rows analysed or not, full suite), and 5 of 5 full db-suite runs (1167 of 1167 each). **Negative
controls:** dropping or breaking any of the three indexes makes the new test fail; restoring them makes it pass. Stage 4 passed again on the final tree (section 2).

## 5. Android device (section B)

**Done.** ADB detected a Samsung SM-A065F (Android 16, arm64, 720x1600) over USB, serial `R8YX81NWVTE`. Expo Go 58.0.7 is installed; the app was run from `marketplace-app` through
Metro with `adb reverse tcp:8081`. It first used the LAN API (`.env` beat the shell variables), so a git-ignored `.env.local` pointed it at **staging only**
(`https://api.staging.gezalink.et`); the staging API log then showed the phone's own `/v1/config`, `/v1/listings`, `/v1/auth/get-session` and `/v1/me/inbox/unread`.
Phone and password sign-in worked as the staging member `r53-seeker2` after I set that account's phone number on staging (`+251911000096`, verified). **That is a change to a preserved test
account and is recorded here.** Home showed "10 listings available", including the R53 test listing, and the Inbox tab is present.

**Not done, and why.** Before the message steps the phone's ADB authorisation lapsed (`adb devices` says `unauthorized`, and the dialog on the phone has to be accepted again).
I cannot do that from here, so these are **open**: C5.1 (message both ways, a photo, airplane mode then reconnect, delivered once and in order), C4.7(c) (Premium strip and Featured on the phone),
C0.6, the C6.7 parity checklist, and two-device messaging with a second device. **Real-device push (C5.7) is blocked for three reasons independent of ADB:** Android remote push does not work in
Expo Go (it needs a development build with FCM credentials), the Android SDK and Gradle are not installed on this machine, and staging blocks `exp.host` on purpose. Building and
enabling egress both need the owner's approval; I did neither.

## 6. Disk (section D, read only; nothing deleted)

Host `/dev/sda1`: 146 GB, 121 GB used, **25 GB free (83%)**. It was 93% (11 GB free) on 2026-12-17 earlier according to B.10, so the number moves with builds. The host is shared; only items under the `gezalink-` names are ours.

| Consumer | Size | Notes |
|---|---|---|
| Volume `gezalink-prod_walarchive` | **58.2 GB** (3,469 segments, oldest 2026-10-01) | `archive_mode=on`, `archive_timeout=300`: a 16 MB segment every five minutes, about 4.6 GB a day. `pg_stat_archiver`: 3,386 archived, 0 failed. **No replication slots** (0), so nothing holds WAL back; the archive just is never shipped or pruned (`backup` container does not run on production; there is no base backup to replay it on). The database is 23 MB. |
| Docker images (41; 27 in use) | 42.2 GB, **10.2 GB reclaimable** | includes other projects' images (erpnext 8.5 GB, dtfms, rental) that are not ours |
| Docker build cache | 5.8 GB, 5.5 GB reclaimable | |
| `/opt/gezalink-deploy/.turbo` | 4.7 GB | a Turborepo cache inside the deploy tree |
| `/root/.vscode-server` | 4.0 GB | not ours |
| `/var/log/journal` | 1.0 GB | |
| Container logs | up to 257 MB each (erpnext queue workers); none of ours near that; Docker uses `json-file` with no size cap in `daemon.json` | |
| Backups `/opt/gezalink-backups` | 25 MB | newest dump 2026-12-12 |
| `gezalink-staging_pgdata` | 0.5 GB | |

**Cleanup plan (nothing below has been done; each item needs your approval).**

1. **WAL archive (58 GB, the real win).** The archive cannot restore anything today (no base backup). The decision is yours: either set up the base backup and shipping that `docs/ops/backups.md` already
   describes and let `sync-wal.sh` prune, or, once you accept it has no restore value, drop segments older than a cut-off you choose through PostgreSQL's own tooling (`pg_archivecleanup`) rather than `rm`.
   I will not delete WAL files or the volume by hand. Changing `archive_timeout` from 300 to something larger would cut the growth (a config change on production, so your call).
2. **Build cache, 5.5 GB:** `docker builder prune` limited to the cache of `gezalink-staging` builds (never `docker system prune`).
3. **Our dangling and superseded images:** `gezalink-prod-api:pre-v2` (1.9 GB) and `gezalink-prod-scheduler:pre-v2` (1.5 GB) are the pre-cut-over rollback images, **keep until the release is done**. Old staging image layers can go after R5.3 closes.
4. **`/opt/gezalink-deploy/.turbo` (4.7 GB):** a regenerable cache inside a tree you said not to edit; I did not touch it. If you want it gone, say so.
5. Logs: set a Docker `json-file` limit and `journalctl --vacuum-size`, for the host owner to decide (shared host).

**Capacity for the release.** B.10 P2 builds both images on this host. Do not start production builds until at least about 15 GB is free after your cleanup; an api build wrote 2.0 GB of image plus layers and a portal rebuild about the same this session.

## 7. Production plan

B.10 amendment 1 already requires rebuilding **both** the portal image (F3's CSP is baked at build time) and the **api** image (F3's CORS fix lives in `GET /v1/events`). Items to add before the window:
the portal also carries this session's four `refreshInbox` commits, so rebuild it from the final `RC`; the API image is unchanged since `43ce0cf`. The rehearsal of the seven pending migrations
(`docs/dec_13/rehearsal/20261217T052704Z-43ce0cfca/`) stays authoritative; no migration changed since (section 8).

## 8. Other verification details

- **Migrations.** The repository has 31 migration folders; staging recorded all of them. 30 match their `migration.sql` byte for byte by SHA-256 and are finished and not rolled back. The one difference is the baseline
  `00000000000000_baseline`, which differs by design (the database holds the earlier baseline's checksum and `migrate deploy` does not compare it; recorded already in `r5_3_rerun.md` row 14 and the runbook).
  The other 111 staging rows are history that is not in the repository (`migrations_archive`). No migration folder changed since the rehearsal commit `f1a9079` (`git diff --stat` is empty).
- **Axe in Amharic**, signed in as the staging lister, 12 pages (dashboard, plan, invoices, wizard new and edit, inbox, a thread, account, notifications, offers, viewings, a listing page): 0 violations on 11. One violation on the public listing page:
  `document-title`, impact serious. **I investigated it and it is a measurement artefact, not a defect:** requested from the VPS itself, the page has exactly one `<title>` ("R53 recheck chat listing: 18,000 ETB / month, Gezalink") in `/en` and `/am` for both test listings, and a headless
  browser on this workstation, whose path to the VPS is the lossy one above, got the shell without the streamed head. A re-run from a healthy path is still due (`harness/title-check.mjs`).
- **Signed-in browser check (F3 CORS).** The event stream request carried the session cookies, answered `200 text/event-stream` with `Access-Control-Allow-Origin: https://staging.gezalink.et` and `Allow-Credentials: true`; one `EventSource`; the send returned 200; the event arrived 1.1 s after the send and the message showed at 1.9 s; 0 CSP or CORS errors.
- **Staging data changes made this session (not reverted):** about 150 test messages in the R53 conversation from benchmarks, the seeker2 phone number, and the portal image rebuilt four times. The staging API image is unchanged.

## 9. Still open (nothing here is waived)

Amharic native sign-off (R6.5); Upstash suspension propagation and staff-revoke propagation (needs a staging-only Upstash database from you); the production `_cfg` ACL read-only check (an authorised operator; the exact command and the
expected eight-function result are in `r5_3_external_checks.md`); real-device push; the on-device checks in section 5; F3's criterion (section 3); Lighthouse (C6.6), Rich Results (C6.8) and the runbook C.8 items for R5.6 and S7.3, all deferred
with the owners as before; F4a's original "410 eventually", which is still unexplained (the gate itself passes now).

## Evidence in `docs/dec_13/r5_3_rerun2/`

`bench/` (every benchmark result and its load samples, plus the workstation-to-host timing), `planner/` (loop logs before and after, the captured failing plan, the SQL), `gates/` (stages 4, 5, 6, listing gate, migration checksums, signed-in browser check, axe in Amharic, the root run), `harness/` (the scripts that produced them; credentials are read from files outside the repository and are not in any of them).
