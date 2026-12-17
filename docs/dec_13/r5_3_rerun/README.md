# R5.3 re-run evidence (2026-12-16 and 2026-12-17)

Raw output for `docs/dec_13/r5_3_rerun.md`. Everything here ran on **staging** (`gezalink-staging-*`, `staging.gezalink.et`) or on the workstation; production was not touched.

| File | What it is |
|---|---|
| `portal-test.txt` | the full portal suite after the F4 change |
| `stage-4.txt`, `stage-5.txt`, `stage-6.txt`, `stage-4-run2-failed.txt`, `stages-summary.txt`, `stage4-rerun.txt` | `verify-v2-stage.sh 4|5|6` with `V2_GATE_DB=require`; the failed stage-4 run is kept next to the passing one |
| `listing-gate.txt` | `infra/scripts/verify-listing-gate.sh` through Traefik, plus the forwarded-header replay inside the portal container |
| `f2-f4-final.txt` | the `_cfg` ACL, a member's submit plan, and the removal stopwatch on the final staging build |
| `chat-check-*.txt`, `chat-check.mjs` | the signed-in headless-Chrome chat check; runs 1 and 2 are the failures that found the second layer of F3 |
| `axe-member.json`, `axe-check.mjs` | axe-core on ten signed-in member pages |
| `staging-migrations.txt` | `_prisma_migrations` of staging's `gezalink` database (name, checksum, finished, rolled back) |

The two `.mjs` scripts read the staging test members' passwords and tokens from files next to them (`lister.pw`, `stok.txt`, `conv.json`). Those files are **not** committed and the passwords are random per run; create a fresh pair of members (sign-up, `_record_phone_verification`, an active listing, `POST /v1/conversations`) to repeat a run.
