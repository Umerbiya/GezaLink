# GezaLink

Ethiopian property rental and sales platform.

| Part | What it is |
|---|---|
| `apps/portal` | Next.js app: the staff admin dashboard (`/{locale}/admin`) and the public web marketplace |
| `apps/api` | Fastify REST service the mobile app calls (`/v1/*`), plus the cron surface (`/internal/*`) |
| `apps/scheduler` | node-cron process that triggers `apps/api`'s cron jobs |
| `packages/*` | Shared server code (`api`, `auth`, `database`, `core-sdk`, `ui-web`) and the mobile REST client (`api-client`) |
| `marketplace-app` | Expo app for customers and owners |
| `infra` | Self-hosted Postgres, the extracted live SQL surface, and verification scripts |

Start here:

- `CLAUDE.md`: commands, architecture and conventions.
- `docs/architecture/marketplace.md`: the v2 domain (roles, modules, state machines, entitlements, badges). The v1 brokerage workflow is archived at `docs/archive/workflow-v1.md`.
- `docs/oct_19/audit.md` and `docs/oct_19/implementation_plan.md`: the current audit and the phased fix plan.

```bash
pnpm install
pnpm dev          # portal :3000, api :4000, scheduler
pnpm type-check && pnpm test
```
