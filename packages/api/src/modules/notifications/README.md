# `notifications` module (M6)

Templates, preferences, the one sender, in-app notifications, delivery logs and push tokens.

| | |
|---|---|
| **Owns (tables)** | `notification_templates`, `notification_preferences`, `in_app_notifications`, `notification_logs`, `push_subscriptions` |
| **Depends on** | identity |

Source: `docs/nov_30/master_plan.md` §4, `docs/nov_30/spec/engagement.md` §5. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts`, never the tables and never `queries.ts` directly.
- **Every notice goes through `send(deps, key, recipient, vars, opts)`** (`send.ts`). Callers outside a request use the bound `sendNotification` in `../../notify-core.ts`. Nothing else writes a bell row, pushes or emails a notice.
- **No bare `prisma`, no transports here.** `send` takes a `SendDeps` (`db`, `push`, `email`, `origin`); the real ones are bound in `notify-core.ts`. The preference service takes the `Tx` from `withUser`.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` write (`notification.preferences`), with one allow and one deny test per matrix key. Reading your own matrix carries `// permissions: n/a — own rows`.
- **A new key** goes in `templates.ts` (variables, category, channels, derived values, words in en and am, links) and, for a database that already ran the S5.5 migration, in a NEW migration that inserts its rows: the seed block of an applied migration is never edited (`generate-notification-seed` rewrites only the S5.5 one, and `seed.test.ts` pins that). Append the Amharic to `docs/nov_30/amharic_review.md`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/notifications.ts` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## Files

| File | Purpose |
|---|---|
| `templates.ts` | The catalog: keys, categories, channels, zod schemas, derived placeholders, default words and links; `renderTemplate`, `renderNotification`, `seedRows`. |
| `send.ts` | `notifications.send`: validate, language, preferences, render, deliver, log, idempotent per channel. |
| `seed.ts` | The seed block of the migration as SQL (`seedSql`, `withSeed`). |
| `service.ts` | The preference centre: `getMyNotificationPreferences`, `setMyNotificationPreference`, `setMyNotificationLocale`. |
| `plumbing.ts` | `door`: runs a SQL door in a savepoint and turns a bare `RAISE` code into a `DomainError`. |
| `actions.ts` | `'use server'` wrappers for the portal (the preference centre). |
| `queries.ts`, `transitions.ts` | Empty: no read model beyond the preference function, no status column. |
| `index.ts` | The module's public surface. |
| `__tests__/` | `catalog.test.ts` (all 42 keys, both languages, the copy rules), the per-family wording tests, `seed.test.ts`, `notifications.db.test.ts` (the migration, the doors and `send` as the real roles). |

Contracts for this module live in `packages/core-sdk/src/contracts/notifications.ts` and its routes in `apps/api/src/routes/v1/contracts.ts`.
