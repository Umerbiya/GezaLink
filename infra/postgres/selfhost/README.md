# `selfhost/` — the Phase 1 database

What the VPS runs. Built by
[`provision-selfhost-db.sh`](../../scripts/provision-selfhost-db.sh). (Its gate, `verify-phase1.sh`, was
deleted in v2 S2.5: it asserted v1 object counts. `git show 3ddd570:infra/scripts/verify-phase1.sh`.)

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/provision-selfhost-db.sh
```

Result: `postgres://gezalink_app:devpassword@localhost:55433/gezalink` — 61
tables, 3 views, 114 functions (107 `SECURITY DEFINER`), 57 RLS-enabled tables,
6 policies, 417 replayed grants, and **one extension: `plpgsql`**.

## How it is built

Not by replaying migrations. `prisma migrate deploy` cannot rebuild this
database — 18 production tables have no `CREATE TABLE` in the repository, the
history breaks 9 migrations into 54, and 102 of 114 live functions never
entered Prisma's history (`docs/api/phase-0-findings.md` §1). The live dump is
the only complete source.

So provisioning is three steps, and the middle one is the only one that thinks:

```
extracted/live-schema.sql   restored verbatim, as gezalink_owner
        ↓
selfhost/10-transform.sql   the entire delta — four deletions, two additions
        ↓
extracted/grants-*.sql      417 grants, plus selfhost/20-grants.sql for what
   + selfhost/20-grants.sql  the transform created
```

There is no generated copy of the schema in this directory. The transform is
the review surface: read it and you have read every way the self-hosted
database differs from production.

## Files

| File | |
|---|---|
| `00-roles.sql` | `anon`, `authenticated`, `service_role`, plus `gezalink_owner` and `gezalink_app`. Read the comment on `gezalink_owner` before changing anything here. |
| `10-transform.sql` | The delta. Drops the GoTrue trigger, the `storage` schema, and GoTrue's 27 tables and 9 enums; adds the `auth.users` projection and `job_outbox`. |
| `20-grants.sql` | Grants for what the transform created. The other 417 come from `../extracted/`. |
| `90-phase2-auth-users-view.sql` | ~~The Phase 2 swap of `auth.users` from table to view over Better Auth.~~ **Applied in Phase 2** — the swap shipped as section 3 of `packages/database/prisma/migrations/20260928120000_better_auth_identity/`, which is where plan §1.9 said it belonged ("in the same migration that creates `ba_user`"). This file is now a reference copy; do not run it directly — it lacks the guard that stops `DROP TABLE auth.users` from executing against a real GoTrue database. |

## Four things to know before changing anything here

**Ownership is authorization.** Every object is owned by `gezalink_owner`, and
that role has `BYPASSRLS`. On Supabase the owner is `postgres`, a superuser,
and superusers bypass row security unconditionally — which 107 `SECURITY
DEFINER` functions and 3 non-`security_invoker` views quietly depend on.
`public.contact_attempts` has `FORCE ROW LEVEL SECURITY` and zero policies, so
even its own owner is denied without an explicit exemption. Take `BYPASSRLS`
away and `create_contact_attempt()` returns nothing and raises nothing.
The Phase 1 gate (`verify-phase1.sh`, deleted in S2.5) checked the attribute *and* exercised the path.

**`BYPASSRLS`, not `SUPERUSER`.** They are not interchangeable here.
`BYPASSRLS` is the one property that is load-bearing; `SUPERUSER` would also
hand every `SECURITY DEFINER` function the ability to read `pg_authid`, write
files and disable triggers — on a database whose functions are reachable from
two public mobile apps.

**`gezalink_app` is `NOINHERIT` and starts with no privileges.** It is the
analogue of Supabase's `authenticator`. The Phase 3 request context reaches
privileges with `SET LOCAL ROLE anon|authenticated|service_role` alongside
`SET LOCAL request.jwt.claims`; the portal's in-process Prisma client must
`SET ROLE service_role`. A connection that forgets gets permission errors
rather than empty results, which is the right way round and the reason the
friction is worth keeping.

**The four `auth.*` functions are copies, not rewrites.** They arrive through
the dump untouched. The live `auth.uid()` reads the legacy
`request.jwt.claim.sub` GUC before falling back to parsing
`request.jwt.claims`, and `auth.jwt()` returns `NULL` rather than `'{}'` when
unset — neither is true of the paraphrase in the migration plan. Section D of
the gate asserts both, so a future simplification fails loudly instead of
changing what 107 functions see.

## Not here

**No `pg_cron`, `pg_net` or `supabase_vault`.** The development replica
(`../../docker-compose.dev.yml`) has all three because it mirrors live. This
one is the assertion that none is needed: one live cron job existed, it POSTed
to a Vercel URL the portal left long ago, and Phase 9 reimplements it in the
Node scheduler. `job_outbox` is what replaces `pg_net` — durable, retryable and
inspectable, instead of a fire-and-forget HTTP call inside a transaction.

**No `pgcrypto` or `uuid-ossp`.** Installed live, used by nothing: no function
calls `uuid_generate_v*`, `crypt`, `gen_salt`, `digest` or `hmac`, and the 59
columns defaulting to `gen_random_uuid()` are served by core PostgreSQL, which
has had that function built in since 13.

**No data.** [`migrate-data.sh`](../../scripts/migrate-data.sh) loads it, and
writes its dump outside the repository.

**No `docker-compose.prod.yml`, Nginx, pgBouncer or backups.** Phase 10.
