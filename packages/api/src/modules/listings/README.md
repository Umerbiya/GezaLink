# `listings` module (M2)

The listing lifecycle, media, moderation checks and user reports.

| | |
|---|---|
| **Owns (tables)** | `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_revisions`, `listing_moderation_checks` (S3.2), `listing_reports` |
| **Depends on** | identity, billing (`billing.consumeListingSlot`, a stub until S4.3) |

Source: `docs/nov_30/master_plan.md` §4. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts`, never the tables and never `queries.ts` directly.
- **No bare `prisma`.** Every function takes the `Tx` from `withUser(identity, tx => …)` (`../../core/tx.ts`). A bare call runs as `service_role` and bypasses RLS without an error.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` function, with one allow and one deny test per matrix key. A public read carries `// permissions: n/a — <reason>` instead.
- **Status changes only through `transitions.ts`**, the TS door to the SQL transition guard. Never a bare `UPDATE … SET status`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## Files

| File | Purpose |
|---|---|
| `rules.ts` | The pure rules: status sets, what counts as a material edit, the submit gate, rejection reasons. Unit-tested without a database. |
| `service.ts` | Create, edit and read. Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | One function per door of the listing transition table (its header lists each with its matrix key). |
| `revisions.ts` | The review of a material edit to a live listing: propose (called by `updateListing`), apply, reject, withdraw. |
| `media.ts` | Photo and video rows: add, delete, cover, order, the video slot. The bytes go to R2 through `apps/api`'s `/v1/media/*`. |
| `shape.ts` | What the service returns (money as strings, times as ISO strings). |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.

## How a write reaches the database (S3.1)

The service runs as `authenticated`, so the migration `20261201160000_v2_listing_lifecycle` is part of the module: row security (a lister's own rows; admin and moderator read all), column grants (content columns only), `_move_listing` (the door for the status and the columns it implies), `_move_revision`, the price-history trigger and `current_actor()`. A new write to a `listings` column outside the granted content columns is a change to that migration's successor, not a workaround in the service. Tests that prove it run as the real roles: `src/__tests__/module-harness.ts` and `__tests__/*.db.test.ts`.
