# Phase 1 findings — database independence

**Status:** Phase 1 complete. **Gate OPEN.**
**Run:** 2026-09-28, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §4,
and [`phase-0-findings.md`](./phase-0-findings.md), whose §1 and §5 decide most
of what follows.

Reproduce with:

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/provision-selfhost-db.sh
infra/scripts/verify-phase1.sh
```

---

## 0. Summary

A stock `postgres:17` — no `pg_cron`, no `pg_net`, no `supabase_vault`, no
`pgcrypto` — now carries the live SQL surface and serves both the anonymous and
the authenticated request paths. One extension is installed: `plpgsql`.

| Gate section | Result |
|---|---|
| A. Supabase platform independence | **PASS** — 1 extension, no `storage`/`vault`/`cron`/`net` schema, `auth` reduced to 4 functions + 1 relation |
| B. The four legs of authorization | **PASS** — and section E proves each one empirically, not just by attribute |
| C. Object parity with live | **PASS** — 114 functions signature-for-signature, 107 `SECURITY DEFINER`, 6 policies, 3 views, 462 table privileges, 342 routine grants |
| D. The `auth` shim | **PASS** — both GUC spellings, and `auth.jwt()` NULL when unset |
| E. End-to-end request paths | **PASS** — anonymous view read, anonymous write through `FORCE RLS`, per-user isolation |
| F. Data load | **SKIPPED** — structure only; `migrate-data.sh` is written and rehearsal-ready |

Two things changed shape relative to the plan, one of them significantly: §1
adds a role the plan does not have, and §2 deletes a step the plan spends a
page on.

---

## 1. The plan is missing a role, and the omission is silent

**This is the finding of Phase 1.**

The plan's §1.1 creates four roles: `anon`, `authenticated`, `service_role` and
`gezalink_app`. It never says who *owns* the 114 functions, 61 tables and 3
views. Ownership looks like a detail of the restore. It is not; it is the
second of the four legs Phase 0 §5 identified, and getting it wrong produces
exactly the failure mode that phase warned about.

On Supabase every object is owned by `postgres`, a **superuser**, and
superusers bypass row security unconditionally. Two places depend on that:

- `public.contact_attempts` has `FORCE ROW LEVEL SECURITY` and **zero
  policies**. `FORCE` exists precisely to remove the table owner's ordinary RLS
  exemption. An owner without a superuser's unconditional bypass is therefore
  *default-denied on its own table*.
- The three `mobile_*` views are not `security_invoker`, so they read
  `listings`, `listing_media` and `sub_cities` as their owner.

Measured on the self-hosted database, on a synthetic table with `FORCE ROW
LEVEL SECURITY` and no policy, owned by the role under test:

| Owner | Rows returned | Error |
|---|---|---|
| with `BYPASSRLS` | 3 | — |
| without `BYPASSRLS` | **0** | **none** |

Three rows or zero, and nothing raises either way. In production that is
`create_contact_attempt()` — the anonymous "reveal contact" flow on every
high-value listing — returning `listing_not_found` forever, or simply writing
nothing.

### The resolution

A fifth role, `gezalink_owner`: `NOLOGIN`, `NOSUPERUSER`, **`BYPASSRLS`**. It
owns every object; `provision-selfhost-db.sh` restores under `SET ROLE
gezalink_owner`.

`BYPASSRLS` rather than `SUPERUSER` is the part worth defending. It reproduces
the one property that is load-bearing and nothing else. `SUPERUSER` would
additionally give all 107 `SECURITY DEFINER` functions the ability to read
`pg_authid`, write files through `COPY ... PROGRAM`, and disable triggers — on
a database whose functions are directly reachable from two public mobile apps.
The migration is an opportunity to drop that, not a reason to carry it.

`verify-phase1.sh` asserts the attribute in section B *and*, independently,
exercises the path in section E. Removing `BYPASSRLS` fails four checks across
both sections.

### `gezalink_app` is `NOINHERIT`, and that has consequences for Phases 3 and 7

The plan's `gezalink_app` "may `SET ROLE` to the three above". Implemented
literally that is Supabase's `authenticator`: `LOGIN NOINHERIT`, member of all
three, **no privileges of its own**. A fresh connection can read nothing until
it issues `SET LOCAL ROLE`.

That is the correct shape — it makes the "which role is this query running as"
question impossible to answer by accident — but it is an obligation two later
phases inherit:

- **Phase 3** must `SET LOCAL ROLE anon|authenticated|service_role` in the same
  transaction as `SET LOCAL request.jwt.claims`. Setting the claims without the
  role gives an `auth.uid()` that matches and a `current_user` that cannot read
  the table the policy is protecting.
- **Phase 7**, when the portal's in-process Prisma client moves onto this
  database, must `SET ROLE service_role` — that is what replaces the Supabase
  service key.

Forgetting either produces permission errors rather than empty results, which
is the right way round and the reason `NOINHERIT` is worth the friction.

---

## 2. Three of the plan's Phase 1 steps describe work that does not exist

### 2.1 There is no `pg_net` trigger to rewrite (§1.4)

The plan spends its §1.4 replacing the body of a trigger on `listing_media`
that calls `net.http_post()` to fire the watermark Edge Function.

**That trigger is not on the live database.** Neither is the
`watermark_retry_15m` cron job. Both come from migration
`20260613000003_media_pipeline`, which was recorded as applied but never run —
the same class of defect as the `recently_viewed` bug in Phase 0 §2.1, and one
of the four proofs in Phase 0 §1 that replaying migration files would *create*
objects production does not have.

`pg_net`'s only real consumer is the single live cron job,
`showing-reminder-15min`, which POSTs to `geza-link-portal.vercel.app` — an
address the portal left when it moved to Cloudflare Workers. Phase 9
reimplements it in the Node scheduler; Phase 1 simply does not install the
extension.

`public.job_outbox` **is** created, because Phase 6 and Phase 9 need somewhere
to put work. It is not a rewrite of anything that exists today.

### 2.2 There is nothing to `setval` (§1.6)

The plan's data-migration step ends by checking sequences, on the grounds that
a missed `setval` means duplicate-key errors on the first write after cutover.
Sound reasoning; `public` has **no sequences**. Every primary key in all 60
tables is a `uuid` defaulting to `gen_random_uuid()`. The only sequence in the
self-hosted database is `job_outbox_id_seq`, which is new and empty.

Both scripts assert this rather than assuming it — an assumption about
sequences that stops being true is discovered at the worst possible moment.

### 2.3 "`prisma migrate deploy` clean from zero on an empty DB" cannot be an exit criterion

It is the last item in the plan's §1.8, and Phase 0 §1 already established it
is impossible: 18 production tables have no `CREATE TABLE` in the repository,
and the history dies 9 migrations into 54. It was carried over from a draft
written before that was known.

What replaced it is object-for-object parity against
`infra/postgres/extracted/`, plus the functional probes in section E. Section C
compares function *signatures*, not just counts — a matching count proves
nothing about the bodies.

---

## 3. Corrections to the plan's SQL

Small, but each would have failed at a different time.

**`auth.uid()` and friends are copied, not written.** Phase 0 §5 said so; Phase
1 does it by restoring them from the dump and never mentioning them again. The
plan's paraphrase drops the legacy `request.jwt.claim.sub` GUC that the real
definition reads *first*, and its `auth.jwt()` returns `'{}'::jsonb` where the
real one returns `NULL`. Section D asserts both spellings and the NULL.

**The plan's `auth.users` view has a type error.** It maps
`u."emailVerified"` — a boolean in Better Auth — straight onto
`email_confirmed_at`, a `timestamptz`. `90-phase2-auth-users-view.sql` uses
`CASE WHEN u."emailVerified" THEN u."updatedAt" END`.

**The view was missing a key `become_owner()` reads.** The plan builds
`raw_user_meta_data` with `full_name` and `phone_number`. `become_owner()`
coalesces `->>'full_name'` then `->>'name'`, and reads `->>'phone'`, not
`phone_number`. All four keys are now emitted, by both the Phase 1 projection
table and the Phase 2 view — with identical column lists, so the swap cannot
change what the three reader functions see.

**`--disable-triggers` on `pg_dump` is inert for a custom-format archive.** It
only affects plain-text output. The flag that does the work is `pg_restore`'s.
Both were in the plan's snippet; only one of them was doing anything.

**`auth.users` is a table in Phase 1, a view in Phase 2.** `public.ba_user`
does not exist until Better Auth's models land, and three `SECURITY DEFINER`
functions read `auth.users` on paths the mobile apps depend on — so it has to
resolve at every point between here and cutover. `90-phase2-auth-users-view.sql`
is written and reviewed; it is one `DROP TABLE` + `CREATE VIEW` away and is
deliberately not applied yet.

**`handle_new_user()` is kept, orphaned.** Its trigger is dropped (it cannot
exist on a view, and profile creation belongs in the signup transaction — plan
§2.4). Dropping the function too would take the count to 113 and break parity
for no gain. It is on the Phase 12 list with the rest of the Supabase residue.

---

## 4. What Phase 1 built

| Artifact | |
|---|---|
| `infra/docker-compose.selfhost.yml` | Stock `postgres:17`, port 55433. The assertion that no Supabase extension is needed. |
| `infra/postgres/selfhost/00-roles.sql` | The five roles, including `gezalink_owner` |
| `infra/postgres/selfhost/10-transform.sql` | **The whole delta from production.** Four deletions, two additions, each with its reason |
| `infra/postgres/selfhost/20-grants.sql` | Grants for what the transform created |
| `infra/postgres/selfhost/90-phase2-auth-users-view.sql` | The Phase 2 swap, written now, applied then |
| `infra/scripts/provision-selfhost-db.sh` | restore → transform → grants, and fails if the transform reached further into `public` than `+1 table` |
| `infra/scripts/migrate-data.sh` | The Phase 11 cutover script. Dumps outside the repo, refuses a non-empty target, verifies row-by-row against live |
| `infra/scripts/verify-phase1.sh` | The gate. Safe against a populated database — section E rolls back |
| `packages/database/src/client.ts` | Pooler-guard message rewritten for our infrastructure (plan §1.7) |

### The dev replica stays

`docker-compose.dev.yml` and `docker-compose.selfhost.yml` are both wanted, and
they are not duplicates:

- **dev (port 55432)** mirrors *live* — Supabase extensions, `pg_cron`, the
  `pg_net` shim. It is what Phases 2–8 develop against, because it behaves like
  the database the mobile apps talk to today.
- **selfhost (port 55433)** is the *target*. If the schema restores and the
  RPCs pass here, there is no hidden Supabase dependency left.

Running both at once is the point.

---

## 5. Exit criteria

Against the plan's §1.8, with the two corrections from §2 above:

| Criterion | Status |
|---|---|
| New PG boots; no `pg_net`, no `supabase_vault`, no `pg_cron` | **Done** — one extension: `plpgsql` |
| `anon`/`authenticated`/`service_role` exist; all grants replayed | **Done** — 462 table privileges (75 statements), 342 routine grants |
| All functions and policies created without error | **Done** — 114 functions signature-for-signature, 107 `SECURITY DEFINER`, 6 policies, 57 RLS tables |
| `SET request.jwt.claims` → `auth.uid()` returns that uuid | **Done** — and the legacy `request.jwt.claim.sub` path too |
| Smoke test against a real RPC | **Done, widened** — `get_my_listings()` for two different users, anonymous reads of `mobile_listings`, and `create_contact_attempt()` writing into a `FORCE RLS` table |
| Row counts match; sequences advanced | **Tooling done, load not run** — §6. `public` has no sequences to advance (§2.2) |
| ~~`prisma migrate deploy` clean from zero~~ | **Replaced** — impossible (§2.3) |
| *(added)* Every object owned by a `BYPASSRLS`, non-superuser role | **Done** — §1 |
| *(added)* Breaking one leg of authorization closes the gate | **Verified** — removing `BYPASSRLS` fails 4 checks in sections B and E |

---

## 6. Not done, deliberately

**The data load has not been run.** `migrate-data.sh` is written, syntax-clean
and rehearsal-ready, but running it takes a full `pg_dump` of production —
every lead, phone number and offer — onto local disk. That is a decision to
take deliberately, with a destination chosen, not a side effect of a build
script. Run it when you want the rehearsal:

```bash
set -a && . apps/portal/.env && set +a
DATA_DUMP_DIR=~/gezalink-rehearsal infra/scripts/migrate-data.sh
infra/scripts/verify-phase1.sh     # section F now runs
```

The script refuses to write anywhere under the repository, refuses a target
that already has rows, restores with `--exit-on-error`, and verifies every
table against live rather than against the Phase 0 snapshot. Shred the dump
afterwards — the last line tells you how.

**`schema.prisma` has not been aligned to production.** Phase 0 §6 proposed
this for Phase 1: adopt the live foreign-key names, add the six constraints
production has that Prisma does not model, and take
`extracted/accepted-drift.sql` to empty. It is a datamodel change with no
bearing on whether the self-hosted database works, it touches models the portal
uses today, and the 29 accepted statements are baselined and gated. It belongs
with the Phase 12 cleanup, or its own change — not inside the phase that
rebuilds the database.

The risk it leaves open is unchanged and worth restating: a future
`prisma migrate dev` would silently drop six real foreign keys
(`advisor_profiles.fk_advisor_profile_blocked_by`, three on
`lister_verification_tasks`, two on `listing_reports`). Until the datamodel
catches up, do not run `migrate dev` against this database.

**Phase 10 artifacts.** `docker-compose.prod.yml`, Nginx, pgBouncer, TLS,
backups and monitoring are Phase 10 and are not sketched here.
