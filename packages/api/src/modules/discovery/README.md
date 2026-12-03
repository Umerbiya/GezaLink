# `discovery` module (M3)

How seekers find listings: search, filters, ranking, favourites, saved searches, recently viewed.

| | |
|---|---|
| **Owns (tables)** | `saved_searches`, `user_favorites`, `recently_viewed`, search read models and ranking |
| **Depends on** | listings, billing (boost state) |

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
| `ranking.ts` | (S4.5) The pure ranking rules: the organic orders (Recommended, Newest, price), `liveBoost` (the one Prisma form of "a boost is running"), the page cursor that carries the Premium strip's ids, `pickPremium` / `pickFeatured`. No database client; the reads are `public/search.ts` (`runSearch`, `runFeatured`). The rotation itself is `@Gezalink/core-sdk/ranking`. |
| `service.ts` | Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | The status state machine for the entities this module owns. |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.
