# `admin` module (M7)

Staff console services, audit trail, feature flags (`flags.ts`, S0.2: `isEnabled`, 30 s cache, audience = roles | profile_ids | percent, OR-ed), system configuration and the city / sub-city reference data.

S6.1 adds the console's three services: `dashboard.ts` (role-aware counts), `flag-admin.ts` (list, toggle, history of flags) and `settings.ts` (the grouped configuration editor with version history), their constants in `rules.ts` and their wrappers in `actions.ts`. All go through Admin-only or staff-only SQL doors (`_flags_admin_list`, `_set_feature_flag`, `_settings_save`, `_dash_*`, ...); see `docs/ops/admin-console.md`.

| | |
|---|---|
| **Owns (tables)** | `audit_logs`, `feature_flags`, `system_configuration`, `cities`, `sub_cities` |
| **Depends on** | all modules (read) |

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
| `service.ts` | Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | The status state machine for the entities this module owns. |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.
