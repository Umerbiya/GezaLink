# GezaLink

Ethiopian property rental and sales platform.

| Part | What it is |
|---|---|
| `apps/portal` | Next.js app: the staff admin dashboard (`/{locale}/admin`) and the public web marketplace |
| `apps/api` | Fastify REST service the two mobile apps call (`/v1/*`), plus the cron surface (`/internal/*`) |
| `apps/scheduler` | node-cron process that triggers `apps/api`'s cron jobs |
| `packages/*` | Shared server code (`api`, `auth`, `database`, `core-sdk`, `ui-web`) and the mobile REST client (`api-client`) |
| `marketplace-app` | Expo app for customers and owners |
| `partner-app` | Expo app for brokers |
| `infra` | Self-hosted Postgres, the extracted live SQL surface, and verification scripts |

Start here:

- `CLAUDE.md`: commands, architecture and conventions.
- `docs/architecture/workflow.md`: the brokerage workflow (customers, requirements, showings, offers, agreements, deals).
- `docs/oct_19/audit.md` and `docs/oct_19/implementation_plan.md`: the current audit and the phased fix plan.

```bash
pnpm install
pnpm dev          # portal :3000, api :4000, scheduler
pnpm type-check && pnpm test
```
