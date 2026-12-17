# R5.3 consolidated release report (2026-12-17)

**Verdict: R5.3 is BLOCKED. R5.6 has not started and must not start until the owner authorises it in writing.**
Nothing was pushed. Production was only read. All tests ran on `gezalink-staging-*` or a local copy.

## 1. Pass or fail, one line each

| Gate | Result | Evidence |
|---|---|---|
| F3 messaging latency (web), original criterion: median send-to-display <= 2 s, none over 5 s | **NOT PASSED** (never demonstrated; this workstation's network path fails the gate) | `r5_3_rerun2.md` A1, B3 |
| F4 closed listings answer 410 / 404 | passed on staging; "410 eventually" deferred | stage 5 status |
| F5 React hydration mismatch (#418) on listing pages | **PASSED**: 12 of 14 loads failed before the fix, 0 of 18 after, on the real staging build | B2, `e414825` |
| F6 app "open on web" links pointed at a dead host | **FIXED**, verified on the phone | C6, `72af351` |
| F7 offline queue did not send after reconnect | **FIXED**, 3 of 3 messages delivered 4.4 to 5.4 s after Wi-Fi returned; no automated test | C4, `9a9d055` |
| C5.1 text and photos, phone and browser | **PASSED** (delivery, order, once only) | C2 |
| C4.7(c) Premium and Featured | **PASSED** | C5 |
| C6.7 parity walk | walked; gaps listed (payments, uploads, deep links, 3 known rows; rows 26/27 are the owner's) | C6 |
| Portal and app gates | portal 773 tests, app 522 tests, type-check clean, lint 0 errors | B2, C7 |
| WAL archive copy and restore rehearsal | **PASSED** (3,483 of 3,483 files identical, PITR rehearsed on an isolated scratch Postgres) | `r5_3_wal_recovery.md` |
| B.10 P2 rollback (staging drill) | **PASSED** (distinct-image retag and back, HTTP 200 at each step) | B5 |
| C5.7 push on a real device | **NOT RUN** (needs your Firebase project, Expo credential, a development build, and your yes to `staging-push-egress.sh open`) | `r5_3_external_checks.md` 5b |
| Native Amharic sign-off | **OPEN** | R6.5 |
| Upstash suspension and staff-revoke propagation | **OPEN** (needs a staging-only Upstash database) | B8 |
| Production `_cfg` ACL read-only query | **OPEN** (needs an authorised operator; query written) | B8 |
| Disk for production image builds (15 GB minimum, 20% preferred) | **NOT MET** (about 24 GB free, 84% used; you are freeing space) | B5 |
| Lighthouse C6.6, Rich Results C6.8, runbook C.8 items | **DEFERRED, not waived**; owner and target below | A-sections |

## 2. Decision made for the owner: phone receive latency (finding M1)

The app polls instead of holding a socket, so a lister's message reached the phone in 3.8 to 11.9 s (five sends). **Decision: the web F3 limit is not applied to the app, and this is recorded as a known limitation, not a pass.** Reasons: F3 was defined for the web; a realtime channel for the app is a feature that would need its own design, tests and a new app build; the messages are delivered once and in order. **Owner of the limitation:** product owner. **Target:** a decision before the app is promoted in the stores. The owner can overrule this and require a socket or a faster poll.

## 3. Deferred, with owner and target

| Item | Owner | Target |
|---|---|---|
| Lighthouse C6.6, Rich Results C6.8 | owner / web lead | after the production deploy, before the public launch announcement |
| Runbook C.8 items for R5.6 and S7.3 | owner | during R5.6 and S7.3 |
| F4a "410 eventually" | owner | after launch monitoring |
| Mobile receive latency (M1) | product owner | before store promotion |
| Production base backup and WAL retention (proposal A to D, none approved) | owner | before any WAL pruning; independent of R5.6 |

## 4. What only the owner can supply (each unblocks a gate)

1. **F3:** run `harness/f3-run.sh` from a machine with a reliable path to `staging.gezalink.et`, before and after the gate; give an `age` public key so the three credential files can be sent encrypted (no passphrase in chat). The original criterion stays.
2. **Disk:** free space so at least 15 GB (preferably 20%) is free; I will report the actual number immediately before any production build.
3. **Push:** a dedicated staging Firebase project, the FCM key uploaded to Expo by you, a development build, and your yes to the exact egress change.
4. **Amharic:** a native reader's sign-off.
5. **Upstash:** a staging-only database; and an operator for the production `_cfg` query.

## 5. Residual risks

F3 unproven for the web; the app's offline-queue fix has no automated test and was checked on one phone in Expo Go; production has no restorable base backup (a finding on its own); the WAL archive grows about 4.6 GB a day; push is unproven on a device; flags stay off in production until the image carrying `e414825` is live.

## 6. Authorisation requested

To start R5.6, reply in writing with **either**: (a) the items in section 4 are done and you authorise R5.6; **or** (b) the exact gates you accept as open, with your name against each, and your authorisation. Until then R5.3 stays `Dec13-Blocked`.
