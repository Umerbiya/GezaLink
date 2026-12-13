# dec-13 verification: 2026-12-13

**Result: there is nothing to verify yet.** `STATUS.md` shows **0 of 35** findings closed and **0 of 37** phases done. No finding was re-checked as "closed", and no fix exists to introduce a regression.

## Why STATUS.md is believable

`STATUS.md` is generated from `Dec13*` commit trailers (`pnpm dec13:status`). I checked that it is not merely stale:

| Check | Output |
|---|---|
| `git log --all --grep='Dec13'` | no commits |
| `git log ef4c67d..HEAD` (commits since the audit baseline) | 0 |
| Working-tree changes (`git status`) in any file a finding cites (`prisma.config.ts`, `tenant-account.ts`, `notification-retry.ts`, `sms.ts`, `email/send.ts`, `listings/{service,media,rules}.ts`, `storage/r2.ts`, `notify-saved-searches.ts`, `drain.ts`, `server.ts`, Dockerfiles, `eas.json`, `registry.test.ts`, `extract-live-sql.sh`) | none. The 43 uncommitted files are the contact-preferences work the audit already counted (AUD-020). |
| `scripts/dec13-status.ts` and its test | untracked, so the status generator is itself uncommitted |

## Spot re-run of evidence checks (confirming "still open")

These are not closure checks. They confirm that the audit's evidence still reproduces, so STATUS.md's 0 is accurate.

| Finding | Check | Output | State |
|---|---|---|---|
| AUD-003 | `sed -n 4,8p packages/database/prisma.config.ts` | `config({ path: resolve(__dirname, "../../.env") })`, unconditional | not fixed |
| AUD-031 | `grep "Retry: template" notification-retry.ts` | `:118 payload?.body ?? \`Retry: template ${log.template}\`` | not fixed |
| AUD-010 | `grep EMAIL_DEV_RECIPIENT_OVERRIDE email/send.ts` | the override is still read in `send.ts` | not fixed |
| AUD-004 | `tenant-account.ts` | still sets `deleted_at` only (`:98`); no `status`/door call | not fixed |
| AUD-033 | `grep -c "^USER"` on the 3 Dockerfiles | 0, 0, 0; `.github/dependabot.yml` absent | not fixed |
| AUD-002 | `git branch -r --contains HEAD`; `git config branch.<b>.remote` | 0 branches; "no upstream" | not fixed |
| AUD-008 | `grep photosReplacedRatio` in `modules/listings` | defined in `rules.ts:73-110`; `media.ts:10` says it is "not fed from here yet" | not fixed |
| AUD-024a | `ls packages/database/create-table.js` | file exists | not fixed |

I did not re-run the remaining findings' checks, since none is claimed closed.

## Regressions

None to report: no fix has landed, so there is no changed code to review for regressions. The only code that differs from `HEAD` is the contact-preferences work, which the audit already covers (AUD-020) and which is out of scope here.

## When to re-run

Once a phase lands with a `Dec13-Done: R<n>.<m>` trailer and `pnpm dec13:status` is regenerated, re-run this check for the findings that phase resolves. Then check the files it touched for regressions. Start with R1.1, R1.2 and R1.4, which STATUS.md lists as ready.
