# Stage 2: baseline

## 2.1 Commit and push (REL-01)
- Review and commit the `/api/auth/*` alias with its tests, the light-theme default and the test ids; keep `.claude/`, `qa-artifacts/`, `image.png` out unless wanted. Push.
- Verify mobile Google sign-in on a build against the deployed API; if production lacks the alias, deploy it (can share the 1.1 window).

## 2.2 Legacy sweep green (CI-01)
- Reword the new hit in `marketplace-app/src/lib/roles.test.ts` (or pin it with a reason, as `core-sdk`'s twin is), then `verify-legacy-sweep.sh --update`.
- Run `pnpm install` locally to repair the broken plugin link and run portal lint.

## 2.3 Connect alerting (OPS-01)
- Owner supplies a webhook; set `ALERT_WEBHOOK_URL` in the scheduler env, recreate, and confirm a test message reaches a person.

## 2.4 Triage advisories (DEP-01)
- Decide reachability for `nodemailer`, `exceljs`/`unzipper`, `zod` 3, `source-map-js`; bump or override those that are reachable; note the rest as accepted. Run `npm audit` in `marketplace-app`.
