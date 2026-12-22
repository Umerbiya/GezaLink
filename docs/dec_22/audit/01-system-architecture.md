# 01. System architecture

**Correction to the brief:** `apps/api` is a **Fastify** service, not a Next.js API. There is no Supabase. The canonical descriptions are `CLAUDE.md` and `docs/architecture/marketplace.md`.

## Map

```
 marketplace-app (Expo) ── REST ──> apps/api (Fastify :4000) ──┐
                                      /v1/*  /v1/auth/*        │
 apps/portal (Next 16 :3000)                                   ├─> packages/api (services, authorization)
   (public) + (member) + (wizard) ── Server Actions, in process┤        │ withUser(): role + JWT claims
   admin                          ── Server Actions, in process┘        v
 apps/scheduler ── POST /internal/cron/* ──> apps/api            Postgres 17 (RLS, SQL doors, guard triggers)
                                                                 Redis · Upstash (deny-list) · R2 (public + private) · email · SMS · Expo push · Google
```

| Question | Answer |
|---|---|
| Source of truth | Postgres. Status columns change only through SQL doors (guard triggers). |
| Who owns business operations | `packages/api/src/modules/*` and SQL functions. Web calls them in process, mobile over `apps/api`. |
| Where authorization is enforced | `core/permissions.ts` (matrix, tested against a doc) plus RLS and door checks. |
| Duplicate logic | Pure rules copied into `api-client/src/shared`, pinned by JSON fixtures. Two listing-read implementations (web Prisma search, mobile `mobile_listings` SQL). Two listing-write implementations (v2 services and v1 `owner_*`). |
| Same feature built differently | The v1/v2 listing writes above (**SEC-01**). |
| Partially connected | Verification (web), orders list (both), agency directory (app). |
| Media | Presigned PUT to R2; keys minted server-side; `listings/`, `videos/`, `avatars/`, `agencies/` public, everything else private. |

## Weaknesses

1. A second, older write path to listings lives in the database and is exposed over HTTP (SEC-01).
2. The newer rules (text policy, material-change review) are enforced in TypeScript, so any SQL-level writer skips them.
3. One developer machine holds 19 unpushed commits and an uncommitted fix (REL-01).
