# Stage 2 status (2026-12-22)

| Phase | State | What |
|---|---|---|
| 2.1 | Pushed; **production step open** | `/api/auth/*` alias with tests, light-theme default, test ids, pushed to `v2/overnight-20261130`. Production still answers 404 on `/api/auth/callback/google` (probed read only), so app Google sign-in stays broken until `apps/api` is deployed; then check it on a build. |
| 2.2 | Done | Legacy sweep green; portal lint passes after `pnpm install`. |
| 2.3 | **Blocked: needs the owner's webhook** | Nothing changed. |
| 2.4 | Done | See below. The zod guard is local until deployed. |

## What is local only
The GitHub repository is public. Stage 1 (SEC-01, SEC-02), the zod guard and `docs/dec_22/` describe holes still open in production, so they are committed locally and **not pushed**. Push them after the release.

## Deviations
- **Theme default rewritten.** The uncommitted component called `setTheme('light')`, which is stored in the browser and so also changed the staff console's "system" default. It is now a per-route `defaultTheme` (`apps/portal/lib/theme-default.ts`); nothing is stored.
- **Legacy sweep:** the new hit was reworded (`super_admin` still covers a retired v1 role), and `--update` dropped three stale pins.
- Not committed: `.maestro/`, `.agents/`, `skills-lock.json` (not named by the plan), `.claude/`, `qa-artifacts/`, `image.png`. Mobile navigation edits and a `TEMP-QA-REPRO` sign-in bypass in `src/app/_layout.tsx` were being made by someone else in this checkout and were left alone. **The bypass must not be committed.**

## 2.3 to finish (production)
Set `ALERT_WEBHOOK_URL` in the scheduler env file on the server (`infra/env/scheduler.env`), recreate `gezalink-prod-scheduler`, then send a test through the same path:

    docker exec gezalink-prod-scheduler-1 node -e 'fetch(process.env.ALERT_WEBHOOK_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:"GezaLink test alert"})}).then(r=>console.log(r.status))'

(Container name assumed from the compose project; check with `docker ps`.) Done when a person has seen the message.

## 2.4 advisory triage
`pnpm audit --prod`: 105 before, 85 after.

| Package | Decision | Why |
|---|---|---|
| `nodemailer` 7 | **bumped to 10** | runs when `EMAIL_PROVIDER=smtp`; delivery checked against a local fake SMTP server |
| `zod` 3 | **guarded** | reachable: one 2 MB body of bad array elements took the process to about 650 MB. zod 4.6.6+ is a major migration, so arrays over 1000 are refused first (`@Gezalink/core-sdk/input-size`): every `apps/api` body, and the portal's guest inputs. Signed-in portal actions that parse arrays are not covered. |
| `unzipper` (via `exceljs`) | accepted | Zip Slip is in extraction to disk; the import reads with `xlsx.load`, and `exceljs` uses `unzipper` only in its streaming reader |
| `source-map-js` | accepted | build-time CSS processing of our own files |
| `cross-spawn`, `tinypool`, `vite`, `vitest`, `hono`, `mysql2`, `effect`, `deepmerge-ts`, `valibot`, `rollup`, `glob`, `minimatch`, `brace-expansion`, `browserslist`, `postcss`, `nanoid`, `semver` | accepted | build, test or Prisma CLI chains, or patterns that are not user input |
| `@opentelemetry/*` (Sentry), `fast-xml-parser` (AWS SDK), `uuid` | accepted | headers are capped by Node; XML comes from our own storage; the affected `uuid` call is not used |

`marketplace-app`, `npm audit --omit=dev`: 31 (2 critical, 17 high, 12 moderate), nothing changed. They are in the Expo and Sentry build tooling (`cross-spawn`, `shell-quote`, `node-forge`, `xmldom`, `ws`, ...); `react-native-svg`'s CSS parser advisory needs the CSS entry points, which the app does not use. The suggested fixes are major downgrades of `expo`.

## Noticed, not changed
The portal's standalone bundle does not contain `nodemailer` (it is imported by a runtime name), so `EMAIL_PROVIDER=smtp` would fail in the portal container. True before the upgrade too; production uses Resend.

## Verification
Throwaway Postgres 17: `packages/api` 4280 passed (9 skipped), `apps/api` 679, `portal` 885, `core-sdk` 419, `api-client` 285, `auth` 37, `scheduler` 15; `marketplace-app` jest 596, tsc, eslint clean. `pnpm type-check`, `pnpm lint`, legacy sweep, portal build pass.
