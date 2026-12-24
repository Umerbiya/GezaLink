# Release checklist for 2.5 (add listing on the web)

Written 2026-12-23 from the repository. **Production was not contacted; none of these commands has been run.**

Last release on record: `docs/dec_13/release_runbook.md` F.13 (commit `9e16a897`, 152 migrations, newest `20261230100000`).
So by the records, **SEC-01 is not live**, and the hole is open now, with or without the wizard. It can be released ahead of phase 2.

## Before the window
- [x] The identity-proof work and its two migrations are committed (de212bd).
- [x] 2.1 to 2.4 are committed and green (2026-12-24, not pushed).
- [ ] Run the SEC-01 usage check first, so the evidence is read before anything changes:
      `docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -v ON_ERROR_STOP=1 < docs/dec_22/sec01_production_check.sql`
- [ ] Rehearse the pending migrations on staging. Note: `guard-graph-expected.tsv` and the counts in `rehearse-release.sh` were stale at F.13.
- [ ] Tag the running api and portal images `:pre-addlisting` and record their IDs (runbook B.10, P2).

## The release
Follow runbook B.10 (apps stopped, dump, `migrate deploy` as `gezalink_owner`, new api and portal images, smoke).
Put the migrations and images in **one window**: the old sign-up code keeps writing `pending:` phones and phone-number names, and the
data fixes do not run a second time.

## Check each item (on 161.97.86.152, read only)
`PSQL="docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -X"`

| # | Item | Command | Pass |
|---|---|---|---|
| 1 | Migrations | `$PSQL -c "select migration_name, finished_at from _prisma_migrations where migration_name >= '20261231' and rolled_back_at is null order by 1"` | four rows (`100000`, `110000`, `120000`, `130000`), all finished |
| 2 | Nothing else pending | `$PSQL -c "select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null"` | 156, if nothing was released after F.13 |
| 3 | SEC-01 | `$PSQL -c "select proname, prosrc like '%gone_upgrade_required%' as closed from pg_proc where pronamespace='public'::regnamespace and proname in ('owner_create_listing','owner_update_listing','owner_submit_listing','owner_renew_listing','owner_delete_listing','owner_delete_listing_media','owner_delete_listing_video','owner_set_primary_media','owner_set_media_order') order by 1"` | nine rows, all `t` |
| 4 | SEC-02 (avatar) | `$PSQL -c "select prosrc like '%invalid_avatar_key%' from pg_proc where proname='update_my_avatar'"` | `t` |
| 5 | Data fixes | `$PSQL -c "select count(*) filter (where phone_number like 'pending:%') as pending, count(*) filter (where btrim(full_name) ~ '^\+?[0-9 ().-]+$' and length(regexp_replace(full_name,'[^0-9]','','g'))>=7) as phone_names from profiles"` | `0`, `0` |
| 6 | New images running | `docker ps -q --filter name=gezalink-prod-api --filter name=gezalink-prod-portal \| xargs docker inspect -f '{{.Name}} {{.Image}}'` | the IDs of the release build, not the `:pre-addlisting` ones |
| 7 | Photo upload (staging) | upload a photo in the wizard in a browser | it saves and shows; no CORS or CSP error in the console |
| 8 | Moderation | `/en/admin/moderation/listings` | a named person has agreed to work the queue |

## Switch on
1. `/admin/flags`, `v2_listing_wizard`: enabled, audience = the test account's profile id only. An empty audience means everyone.
2. With that account publish a listing and approve it. Allow 30 seconds for a flag change to take effect.
3. Clear the audience to switch it on for everyone.

The flag gates the **web** wizard pages only; nothing in `apps/api` or the app reads it.

Phone verification on `/account/profile` (2.1) is **not** behind a flag: it is live as soon as the new portal image runs.
Before switching the wizard on, confirm a real number there with the test account and check the code arrives by SMS.

## Undo
| What | How | Lost |
|---|---|---|
| Wizard | switch `v2_listing_wizard` off (about 30 s) | nothing; drafts and submitted listings stay |
| New images | `for s in api portal; do docker tag gezalink-prod-$s:pre-addlisting gezalink-prod-$s:latest; done` then `docker compose -p gezalink-prod -f docker-compose.prod.yml -f docker-compose.traefik.override.yml up -d --no-build --force-recreate api portal` | the new features; these four migrations only change functions and data, so old images run on them |
| Migrations, before the apps accept writes | restore the pre-window dump (runbook B.10, R1) | nothing |
| Migrations, after | fix forward with a new migration. Restoring the dump loses every write since the window | |

Do not undo SEC-01: restoring the old functions reopens the hole.
The data fixes (names, `pending:` phones) can only be reversed from the dump.
