# dec-23 prompts, one per phase

Copy one block into a new Claude Code session at the repo root. Progress is in [STATUS.md](STATUS.md). Order: 1, 2, then 3, 4 and 5 in any order, then 6.

## Standard rules (every prompt uses these)

1. **Read first:** `CLAUDE.md`, `AGENTS.md`, `docs/dec_23/audit_report.md`, `docs/dec_23/implementation_plan/README.md` and the phase's file. For portal code, read the matching guide in `node_modules/next/dist/docs/`. Check each file reference before editing; the code may have moved.
2. **Check the start:** read `docs/dec_23/STATUS.md`. If the phase waits on something unfinished, stop and say so. Run `git status`. The tree holds other people's uncommitted work: never reset, stash, check out or stage it. If you must edit a file that already has uncommitted changes, tell me first.
3. **Scope:** do only the phase's tasks. Report other problems, do not fix them.
4. **Tests:** write a failing test first. At the end run `pnpm type-check`, lint and the tests of each package you touched, plus `infra/scripts/verify-legacy-sweep.sh`. If `marketplace-app` changed: `npx tsc --noEmit`, `npx eslint .` and `npm test` there. If contracts changed: `pnpm generate:api`.
5. **Database:** the root `.env` is production. Use a throwaway local database with `DATABASE_URL` and `DIRECT_URL` set inline, and drop it afterwards.
6. **Browser checks:** run the portal locally against the throwaway database. Point storage, email and SMS at local stand-ins; `apps/portal/.env` holds real storage keys.
7. **Text:** add every new string to `en.json` and `am.json`, and list new Amharic for a native speaker to read.
8. **Ask me before** anything that touches production or staging, a flag there, a push, an app build or a real person.
9. **Finish each task:** commit only your own files, one commit per task. Then tick it in `STATUS.md` with the commit, update the counts at the top and the phase's row, and add a line to the log. Mark a phase ✅ with the date only when its "Done when" is met. A task that needs me stays open: mark the phase ⛔ and say what is needed.
10. **Report:** what shipped, what differs from the plan, what was not run, and the next step.

---

## Phase 1: navigation and layout

```text
Do phase 1 of docs/dec_23/implementation_plan/phase-1-navigation-and-layout.md, following the Standard rules in docs/dec_23/PROMPT.md.

Task 1.1 is already written but not committed, in components/marketplace/account-nav.tsx and (member)/layout.tsx: keep it, move the filter into a tested pure function, and commit it. Then do 1.2 to 1.7 in order.

For 1.4, do not read flags in a shared public layout or a cached page; that would make every public page render per request.

Finish by running the 1.7 browser test twice: with today's flags (only v2_messaging and v2_phone_reveal on) and with all flags on, at 390, 768 and 1366 px.
```

## Phase 2: add listing on the web

```text
Do tasks 2.1 to 2.4 of docs/dec_23/implementation_plan/phase-2-add-listing-on-web.md, following the Standard rules in docs/dec_23/PROMPT.md.

Before 2.1, check whether the identity-proof work (packages/auth/src/identity-proof.ts and the related auth files) is committed. If not, stop and ask me: 2.1 depends on it. Follow marketplace-app/src/components/auth/verify-otp-view.tsx for the password and code steps.

Do not do 2.5. Instead, give me a release checklist for it: what must be on production first (SEC-01 and the migrations up to 20261231130000), how I check each item, and how to undo it.
```

## Phase 2.5: release add listing (owner present)

```text
Help me with task 2.5 of docs/dec_23/implementation_plan/phase-2-add-listing-on-web.md, following the Standard rules in docs/dec_23/PROMPT.md.

Go one step at a time and wait for my go-ahead before each. Start with read-only checks that SEC-01 and the migrations are on production. If SEC-01 is not live, stop: the wizard must not be switched on without it.
```

## Phase 3: verification on the web

```text
Do tasks 3.1 to 3.3 of docs/dec_23/implementation_plan/phase-3-verification-on-web.md, following the Standard rules in docs/dec_23/PROMPT.md.

Documents go to the private bucket only, uploaded through the server like the payment receipt. Never show one from a public address. Test that a member cannot read another member's document or status.

Finish by submitting an ID on the web, approving it in /admin/verifications, and checking that the badge shows on the listing. Leave 3.4 for me and tell me how to switch it on.
```

## Phase 4: orders and billing pages

```text
Do phase 4 of docs/dec_23/implementation_plan/phase-4-orders-and-billing-pages.md, following the Standard rules in docs/dec_23/PROMPT.md.

For 4.2, prove with a database test on two real connections that two simultaneous clicks create one order. For 4.4, if phase 3 is not done, leave the Verification link out of the sidebar groups.

For 4.5, use made-up prices in the throwaway database only, and confirm the payment through the Finance screen, not by calling the database function.
```

## Phase 5: the app

```text
Do tasks 5.1 to 5.5 of docs/dec_23/implementation_plan/phase-5-app-parity.md, following the Standard rules in docs/dec_23/PROMPT.md. Read marketplace-app/CLAUDE.md and AGENTS.md too.

5.3 and 5.4 add contract-first endpoints: declare them in packages/core-sdk/src/contracts, add handlers, run pnpm generate:api, and add the probes the idor-sweep test asks for. Reuse the web's services and limits.

For 5.6, ask me before starting a build. Then give me a short checklist to run on the phone in English and Amharic.
```

## Phase 6: switch billing on (owner present)

```text
Help me with phase 6 of docs/dec_23/implementation_plan/phase-6-switch-billing-on.md, following the Standard rules in docs/dec_23/PROMPT.md.

First check that phases 4 and 5 are done in STATUS.md. Then ask me for the 6.1 decisions: prices, plan terms, VAT, refunds and the free period. Do not invent any value. Record my answers in the STATUS.md log.

After that, go through 6.2 to 6.4 one step at a time and wait for my go-ahead before each. I enter the bank accounts and prices myself; you check them afterwards, read-only. Stop at the first step that fails.
```

---

## Where are we?

```text
Read docs/dec_23/STATUS.md and compare it with git log and the code. Tell me which tasks are done, which are ticked but not really finished, what is blocked and on whom, and which phase to do next. Correct STATUS.md if it is wrong. Do not start any work.
```
