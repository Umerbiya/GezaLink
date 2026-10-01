# Phase 11 findings — cutover tooling

**Status:** Tooling built and gated. **The rehearsal (§14.1), the real T-0
run (§14.2) and a real rollback drill (§14.3) have NOT happened** — all three
need a real VPS, a real public domain with DNS control, a real Supabase
project to revoke grants on, and app-store release access, none of which
exist in this sandbox. This phase could not and did not try to simulate any
of that; see §3.
**Run:** 2026-10-01, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §14.

Reproduce the gate with:

```bash
infra/scripts/verify-phase11.sh
```

---

## 0. Summary

Three new scripts plus their gate: `infra/scripts/rehearse-cutover.sh`,
`cutover-runbook.sh`, `rollback-cutover.sh`, `verify-phase11.sh`. Phase 11's
plan text (§14) is a human runbook, not a build target the way Phases 0–10
were — there was no code to port and nothing to stand up. What was missing
was the thing every other phase already has: a script that runs the real
mechanics (which Phases 1 and 2 already built — `migrate-data.sh`,
`export-auth-users.sh`, `migrate-auth-users.ts`) in the right order, with
timing, confirmation gates sized to each step's actual reversibility, and a
log that a rollback script can reason about afterward, instead of leaving all
of that to an operator's memory under a 2-hour production window.

Three real things were found while building this, none a surprise given the
pattern from Phases 3–10 (the plan's abridged snippets drift from what the
rest of the migration has already built, and nothing here is committed):

1. **§14.2 step 1 names infrastructure Phase 7 and 9 already removed.**
   "Cloudflare Cron Triggers disabled" — there is no Cloudflare Cron Trigger
   left to disable. §1.
2. **`cutover-runbook.sh` and `rollback-cutover.sh` share a safety-critical
   string (the step-9 confirmation log line) with no structural link between
   them** — a future edit to one without the other silently breaks rollback's
   ability to detect a completed DNS cutover. Caught by building the check
   rather than by inspection; `verify-phase11.sh` section C now asserts it. §2.
3. **Phase 10's "infra/ is untracked" finding understated the exposure.**
   `docs/api/`, `apps/scheduler/` and two Phase 2/4 scripts are untracked too
   — the whole migration's deliverables across all eleven phases exist only
   in this working tree, not just the infra scaffolding. §4.

## 1. §14.2 step 1 is stale: no Cloudflare Cron Trigger exists to disable

The plan's T-0 step 1 reads "Maintenance mode on; Cloudflare Cron Triggers
disabled." `CLAUDE.md`'s own description of Phase 7 ("Portal deploys as a
Node standalone container, not Cloudflare Workers or Vercel") and this
branch's working tree (`apps/portal/wrangler.jsonc`, `cron-entry.ts`,
`vercel.json` all deleted) confirm the Cloudflare Workers deploy — and
whatever Cron Trigger dispatch table lived alongside it — is gone. Separately,
`phase-9-findings.md` already unscheduled the one live `pg_cron` job
(`showing-reminder-15min`); `cron.job` on the production project is empty.

The thing that actually needs to stop at T-0 is `apps/scheduler`, the
dependency-free `node-cron` process Phase 9 built, which has dispatched all 13
jobs on a schedule since. `cutover-runbook.sh` step 1 says this explicitly, and
`rollback-cutover.sh --before-dns`'s step 2 says the reverse (restart
`apps/scheduler` against the OLD project) rather than repeating the plan's
stale instruction. A correction blockquote was added directly above step 1 in
`migration-to-rest-api.md` §14.2, in the same style Phases 3/5/9 used for their
own corrections — the history of what the plan said stays visible rather than
being silently rewritten.

**Not otherwise touched:** whether the *prose* elsewhere in §14 means anything
different as a result wasn't re-audited line by line — this correction is
scoped to step 1, which is the only place "Cloudflare Cron Triggers" appears
in §14.

## 2. A structural gap between the two scripts, caught by writing the check for it

`rollback-cutover.sh` decides whether a cutover is still reversible by
`grep`-ing `cutover-runbook.sh`'s own log file for a literal string
(`STEP 9 done — DNS CUTOVER CONFIRMED`) rather than trusting the operator's
`--before-dns`/`--after-dns` flag — deliberately, so a mistaken flag can't
make an already-irreversible cutover look reversible (verified: see §4). But
that means the two scripts are coupled through a string literal with nothing
in the type system or a shared constant tying them together. Renaming the log
line in `cutover-runbook.sh` during a future edit — for clarity, say — would
leave `rollback-cutover.sh`'s grep silently matching nothing, and silently
matching nothing there means `DNS_CONFIRMED` stays `0`, which means a rollback
after a real cutover would walk the **reversible** branch's three prompts
instead of refusing. That is the dangerous direction to drift in.

`verify-phase11.sh` section C extracts both sides and asserts one is a prefix
of the other, so this specific drift fails the gate instead of waiting to be
discovered during an actual rollback. There is no general fix for "two files
agree on a string" short of a shared constant, which was deliberately not
introduced for two bash scripts over one string — the gate check is the
right amount of rigor here, not a refactor.

## 3. What building this did NOT, and could not, verify

Unlike Phases 1–4 and 10, this phase's own gate cannot stand anything up,
because there is nothing locally equivalent to stand up — Phase 10's gate
could at least build and run real Docker images against a real (if
alternate-port) network; Phase 11's actual subject is a production cutover
against systems this sandbox has no credentials or access to touch:

- **The rehearsal itself (§14.1).** `rehearse-cutover.sh` was written and its
  `bash -n`-checked, but running it for real needs `DIRECT_URL` pointed at
  either the real production database or a dev replica seeded with
  representative data — neither was done here. `apps/portal/.env` in this
  working tree already holds the **real production** Supabase pooler
  credentials (`DATABASE_URL`/`DIRECT_URL` → `aws-0-eu-west-1.pooler.supabase.com`,
  project `axsprpztosatvolqnyvm`) — confirmed gitignored
  (`git check-ignore -v apps/portal/.env` → `.gitignore:47`), so no exposure
  there, but it is exactly the credential a careless `source apps/portal/.env`
  would hand to any script run afterward. This phase deliberately never
  sourced that file or ran anything against those credentials — pulling a
  full production data dump is not something to do as a side effect of
  building tooling, only as a deliberately scheduled rehearsal with the user's
  go-ahead, the same bar Phase 0/9's live-database changes were held to.
- **`cutover-runbook.sh`'s automated steps (3+4, 5, 6), for real.** The logic
  for steps 1/2/9/10/11 (prompt, wait for "done", log) and the DNS
  confirmation gate (step 9) and the health-check polling (step 6) were
  exercised by reading the script closely and confirming `bash -n` plus the
  gate's structural checks, but the script as a whole has never been run
  against a live Postgres/VPS — there isn't one here.
- **`rollback-cutover.sh`'s decision logic** was verified directly (not just
  read): fed a synthetic log with no step-9 line and confirmed the
  `--before-dns` path refuses its reversal checklist until all three steps
  are answered yes; fed a synthetic log **with** the step-9 confirmation line
  and confirmed `--before-dns` refuses outright with the correct message;
  confirmed `--after-dns` against the same log correctly demands `DIRECT_URL`
  before attempting its dump. The `--after-dns` dump itself and the
  forward-fix-vs-replay judgment call were not exercised — doing so needs a
  real post-cutover database.
- **Everything Phase 10 §11 already listed as unverifiable** (TLS issuance
  against Let's Encrypt, a restore drill against real R2, sustained load) is
  still unverifiable for the same reason, and Phase 11 adds to that list
  rather than closing any of it: DNS propagation, Supabase dashboard grant
  revocation, and mobile app-store release approval all need real external
  accounts this environment does not have.

## 4. Re-flagging phase-10-findings.md §10, and widening it: four directories are untracked, not one

Phase 10 found `git ls-files infra/` returns nothing and deliberately did not
commit it, calling that "a decision for whoever owns this branch." Checking
the same thing for every directory this migration has touched, while adding
Phase 11's own files, turned up three more in the same state:

```
$ git ls-files infra docs/api scripts apps/scheduler | wc -l   # per directory:
infra:          0 tracked files
docs/api:       0 tracked files
apps/scheduler: 0 tracked files
scripts:        5 tracked files (2 more untracked: migrate-auth-users.ts, reconcile-media-to-r2.ts)
```

So it is not just infrastructure scaffolding at risk — it is **the entire
REST-API migration's documentation** (`docs/api/`: the plan itself plus all
six phase findings docs), **the entire Phase 9 scheduler application**
(`apps/scheduler/`), and the Phase 2/4 one-off migration scripts
(`scripts/migrate-auth-users.ts`, `scripts/reconcile-media-to-r2.ts`). Every
one of Phases 0–11's deliverables, across every phase, exists only in this
working tree. `verify-phase11.sh` section D checks `infra/` specifically (the
directory Phase 11 writes to) as a WARN, not a gate failure, preserving
Phase 10's stance that this is a commit decision for the branch owner — but
the real exposure is these four directories together, and that is worth
surfacing explicitly rather than letting Phase 10's narrower framing stand
uncorrected. Flagged, not fixed: committing this is a decision this findings
doc defers to whoever owns the branch, the same as Phase 10 did.
