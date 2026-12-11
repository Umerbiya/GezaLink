# Gezalink dec-8 remediation: copy-paste prompts, one per module

Each block below is a complete prompt for Claude Code. Copy one block, paste it into a new session at the repo root, and let it run. Order and parallelism are in `REMEDIATION_PLAN.md` (Sequencing): Wave 1 modules (M1, M2, M3, M5, M6) are independent and can run in separate sessions at the same time; M4, then M7, then M8 run in sequence; M9 follows Wave 1; M10 is gated; M11 is deferred.

Every prompt points to the **Standard rules** below, so they apply even though they are not repeated in each block. Progress is tracked in `STATUS.md` (generated): the rules tell the agent to commit with a `Module-Done:` trailer and run `pnpm dec8:status`. Each module's full spec is the file named in its block, in `docs/dec_8/modules/`.

---

## Standard rules (every module prompt applies these)

1. **Read first:** `CLAUDE.md` and `AGENTS.md`, `docs/dec_8/AUDIT_REPORT.md` (the findings the module resolves), the module's section in `docs/dec_8/REMEDIATION_PLAN.md`, and the module file in `docs/dec_8/modules/`. For portal code, read the relevant guide in `node_modules/next/dist/docs/` first (Next 16). Re-check every `file:line` reference before editing: the audit is from 2026-12-08 and the code may have moved.
2. **Check status:** read `docs/dec_8/STATUS.md`. If a module this one depends on is not ✅, stop and tell me which one. Run `git status` and list any uncommitted files that are not yours; do not touch, stage, reset or checkout them.
3. **Start marker:** before you write code, make an empty commit `chore(dec8): start <ID>` with the trailer `Module: <ID>`, then run `pnpm dec8:status`.
4. **Scope:** change only the files the module lists. If the work needs a file outside the list, stop and tell me instead of widening the scope.
5. **Non-negotiables:** `assertCan` on every new service function, with one allow test and one deny test per matrix key. Statuses change only through SQL doors. No bare `prisma` in `apps/api` request paths (`withUser`). Error codes are stable snake_case and are added to both apps' copy maps. Never edit generated files by hand (`pnpm generate:api`).
6. **Production safety:** the root `.env` is production. Never run the Prisma CLI, a migration or a database-writing test with it loaded: set `DATABASE_URL` and `DIRECT_URL` inline to a scratch database. Never `git checkout`, `restore`, `reset` or `stash` a dirty tree; copy files aside before a risky edit. Ask me before anything that touches production, the app stores, real users or a server over SSH.
7. **Verify:** `pnpm type-check && pnpm lint && pnpm test`, then the module's own commands from its file. If `pnpm generate:api` is relevant, `git diff --exit-code packages/api-client apps/api` afterwards. If `marketplace-app` changed: `cd marketplace-app && npx tsc --noEmit && npx eslint . && npm test`. Report failures with their output. Name any step you could not run (no database, no browser, no device) as not run.
8. **Finish:** commit the work (conventional message naming the module) with the trailer `Module-Done: <ID>` on its own line at the end of the message body. If you could not finish, use `Module-Blocked: <ID>` and explain why in the body. Run `pnpm dec8:status` and commit the updated `docs/dec_8/STATUS.md`. Then give me a summary: what shipped, deviations from the plan, what is still open, and the next module. The tracker reads trailers from any line of the message, so a `Co-Authored-By:` line may follow the `Module-Done:` line.
9. **Deviations:** if the code contradicts the audit or the module file, follow the code's reality, append the deviation to `docs/dec_8/deviations.md` (create it if missing, one heading per module), and tell me. Do not silently change the scope.

---

## Utility prompts

### Where are we? / do the next module

```text
Read docs/dec_8/STATUS.md and docs/dec_8/prompt.md. Tell me the overall progress, any blocked modules and why (from the commit bodies), which modules are ready (all dependencies done), and the one I should do next. Then run that module's prompt from prompt.md, applying the Standard rules.
```

### Re-sync the tracker

```text
Run `pnpm dec8:status`. If any module was implemented but never got a trailer, find the commit(s) that implemented it (git log, plus the module's acceptance criteria in docs/dec_8/modules/), confirm the deliverables exist and the module's verification commands pass, and tell me. If I approve, add an empty commit `chore(dec8): mark <IDs> done` with `Module-Done: <IDs>` and regenerate docs/dec_8/STATUS.md.
```

### Re-audit after the modules land

```text
Read docs/dec_8/AUDIT_REPORT.md. For every finding whose module is marked done in docs/dec_8/STATUS.md, re-run the evidence checks in the finding (the git grep, the file and line, the endpoint list) and report fixed, partly fixed or not fixed, with the output. Do not change code. Write the result to docs/dec_8/verification.md.
```

---

## Wave 1: independent fixes (run in parallel)

### M1 Auth rate limits that match the real endpoints

```text
Implement module M1 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_01_auth_rate_limits.md (REMEDIATION_PLAN.md "Module 1"; findings BUG-001, BUG-002, GAP-004, COMP-002). Apply the Standard rules in docs/dec_8/prompt.md.

Goal: one shared rate-limit table, with real Better Auth 1.7.30 paths, applied by both apps/api (/v1/auth/*) and the portal (/api/auth/*), deny-by-default, fail-closed on the paths that send an SMS or an email, and REDIS_URL required in production for apps/api.
- Verify every endpoint name against node_modules/.pnpm/better-auth@1.7.30*/.../dist, not from memory.
- Add the test that enumerates the real auth endpoints and fails when a code-sending or code-checking path has no rule.
Done when: the module's acceptance criteria pass, and the manual check (four reset requests for one number, the fourth is 429, on both hosts) is run or named as not run.
Trailer: Module-Done: M1
```

### M2 Outbox claims become leases

```text
Implement module M2 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_02_outbox_lease.md (finding GAP-001). Apply the Standard rules in docs/dec_8/prompt.md.

Goal: a job_outbox row claimed more than 10 minutes ago is claimable again, counts as an attempt, and is parked after MAX_ATTEMPTS; /jobs/stats and /cron/health report stale claims. No schema change.
- Confirm each handler (listing_media.analyze, notification.send, listing.review, invoice.render, message.push) is idempotent on ctx.jobId; fix and test any that is not.
Done when: the fake-store tests and the real-database test pass, and the kill-the-drain manual check is run or named as not run.
Trailer: Module-Done: M2
```

### M3 Moderation console for reported chat messages

```text
Implement module M3 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_03_chat_report_console.md (finding GAP-002). Apply the Standard rules in docs/dec_8/prompt.md.

Goal: a "Chat messages" tab on /admin/moderation/reports wired to the existing listReportedConversationsAction, readReportedConversationAction (audited, loaded on an explicit click) and resolveReportedConversationAction. No migration, no new matrix key, English-only staff copy.
Done when: a report filed as a user shows in the tab for a moderator, the read writes conversation_read_by_staff, and resolving changes its status (on a scratch database), or the UI is named as not exercised.
Trailer: Module-Done: M3
```

### M5 Harden the remaining legacy admin actions

```text
Implement module M5 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_05_admin_legacy_hardening.md (findings BUG-005, BUG-006, BUG-007). Apply the Standard rules in docs/dec_8/prompt.md.

Goal: updateListingReportStatus and its audit row commit together; getListingReports is paginated and authorizes through the matrix; getAuditLogs filters by relation and uses Addis Ababa day bounds.
- If M3 has not merged, keep your edit of reports/page.tsx to the listing-report fetch and pagination controls.
Done when: the bounds unit test, the rollback DB test and the suspended-moderator / Finance permission tests pass.
Trailer: Module-Done: M5
```

### M6 Make feature flags mean something

```text
Implement module M6 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_06_feature_flags.md (findings GAP-003, DEAD-004). Apply the Standard rules in docs/dec_8/prompt.md.

FIRST ask me one question and wait for the answer: "Should v2_billing switch off every paid action (orders, boosts, subscriptions, invoices) on web, app and API?" Recommended: yes (Path A in the module file). If I say no, take Path B (delete the unread flags).
Done when: FLAG_KEYS has no key without a production reader (a test enforces it), and on a scratch database flipping v2_billing through _set_feature_flag refuses and then allows a purchase.
Trailer: Module-Done: M6
```

---

## Wave 2: legacy removal (in sequence: M4, then M7, then M8)

### M4 Remove the legacy listing-media path

```text
Implement module M4 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_04_legacy_media_removal.md (findings BUG-003, BUG-004, part of DEAD-001). Apply the Standard rules in docs/dec_8/prompt.md.

Goal: delete apps/portal/src/app/api/listings/[id]/media/route.ts and packages/api/src/media.ts so the listing module is the only photo path.
- Run the module's grep check first; if any caller outside the listed files appears, stop and tell me.
Done when: pnpm type-check, lint, the api and portal tests and the portal build pass, and git grep finds no uploadProcessedMedia.
Trailer: Module-Done: M4
```

### M7 Delete dead code

```text
Implement module M7 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_07_dead_code.md (findings DEAD-001, DEAD-002, DEAD-003, DEAD-005). Apply the Standard rules in docs/dec_8/prompt.md. Requires M4 done.

Goal: delete the verified-unreferenced exports, files, i18n namespace and dependencies the module lists. Re-run git grep -nw for each name immediately before deleting it.
- Do not edit marketplace-app/package.json or its lockfile; write the removable app dependencies to docs/dec_8/marketplace-app-deps.md instead.
- Do not delete the three reported-conversation actions (M3 wires them).
Done when: type-check, lint, tests, the portal build, verify-legacy-sweep.sh and the marketplace-app tsc and jest pass, and git diff --stat shows deletions and the lockfile only.
Trailer: Module-Done: M7
```

### M8 Repo hygiene and stale narrative

```text
Implement module M8 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_08_repo_hygiene.md (findings DEAD-006, DEAD-007, COMP-005). Apply the Standard rules in docs/dec_8/prompt.md. Requires M4 and M7 done.

Goal: remove the v1-era root artefacts and shorten stale narrative comments (comments only in source files).
- Before deleting data.md, check each environment for the @gezalink.test accounts and report what you find; do not delete database rows.
- Ask me before touching scripts/overnight-v2.sh, marketplace-app/db/ or anything under infra/postgres/extracted/.
Done when: git diff for any .ts or .tsx file shows comment lines only, the sweep and tests pass, and git grep finds no "Gezalink@2025" outside docs/archive.
Trailer: Module-Done: M8
```

---

## Wave 3: cross-app

### M9 Page the app feed and bound the read endpoints

```text
Implement module M9 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_09_feed_paging.md (findings PERF-001, BUG-008). Apply the Standard rules in docs/dec_8/prompt.md. Requires Wave 1 (M1, M2, M3, M5, M6) done.

FIRST run git status. marketplace-app has someone else's uncommitted changes (package.json, package-lock.json, several src files). Ask me to commit or stash them before you edit the app. If they stay, do the apps/api half only and report the app half as blocked. Never checkout, restore or reset them.
Goal: the feed defaults to 50 (max 100) for clients that send the new marker, stays 1000 for installed builds; the app pages and sends its filters to the server; /listings/media accepts at most 100 ids.
Done when: the API tests, the marketplace-app tsc and jest, and the k6 feed run on the scratch fixture (numbers recorded in docs/nov_30/stage_7_status.md) pass or are named as not run.
Trailer: Module-Done: M9
```

---

## Gated

### M10 Retire the compatibility stubs

```text
Start module M10 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_10_compat_stub_retirement.md (finding GAP-005). Apply the Standard rules in docs/dec_8/prompt.md. Requires M7 done.

Do the GATE first and do nothing else until it passes: ask me to run (or give you the output of) infra/scripts/v1-endpoint-usage.sh against production logs covering at least 30 days, and record the per-stub counts and app versions under S7.3 in docs/nov_30/stage_7_status.md. Do not connect to the production server yourself.
If any of the 21 stubs was called by a supported app version in the last 14 days, stop: commit the evidence with the trailer Module-Blocked: M10 and a body saying why, and tell me. Otherwise continue with the module file. The drop migration is applied only to scratch databases; I apply it to production from the runbook.
Trailer: Module-Done: M10 (or Module-Blocked: M10)
```

---

## Deferred (after launch)

### M11 Complexity refactors

```text
Implement ONE step of module M11 of the Gezalink dec-8 remediation plan: docs/dec_8/modules/module_11_complexity_refactors.md (findings COMP-001, COMP-003, COMP-004, OPS-001). Apply the Standard rules in docs/dec_8/prompt.md. Requires M4, M5 and M7 done.

Ask me which numbered step to do (1 geography, 2 notifications/account/profile, 3 the v1 listings admin list, 4 logging, 5 large files, 6 fixture coverage), then do only that step as its own commit. It must be behaviour-preserving: response shapes, error codes and revalidation paths unchanged. Add the deny test beside each allow test.
Commit with `Module: M11` for a finished step; use `Module-Done: M11` only when I confirm all six steps are done.
```
