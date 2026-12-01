# Stage 2 status

## S2.1 Dependency analysis of the SQL surface

**Shipped** (analysis tooling and a review document only: no migration, no application code, no i18n string, nothing applied to any database)

| Layer | What |
|---|---|
| `infra/scripts/v2-sql-dependencies.sh` + `.sql` | For every table whose verdict is `drop`: dependent views (`pg_rewrite`), RLS policies, triggers (including the one on `auth.users`), functions found two ways (`pg_depend`, and a word-boundary search of every `pg_get_functiondef()`, because `pg_depend` cannot see inside plpgsql), foreign keys from kept tables, table grants and column ACLs, owned sequences, enum types. Also the function **call graph**, the columns S2.3 drops (and which kept SQL still reads them), and the v1-only `ListingStatus` literals. Merges that with the verdicts and writes the generated half of `docs/nov_30/sql_drop_list.md`, ending in the ordered DROP plan. Flags: `--check`, `--stdout`, `--rehearse`. |
| `infra/scripts/v2-sql-verdicts.tsv` | The hand-reviewed decision for each object: kind, name (globs allowed, first match wins), `drop` / `rewrite` / `keep`, the migration that acts on it (S2.2 / S2.3 / S2.4), a reason. 77 tables, 24 columns, 206 functions, 5 views, the triggers, policies, constraints and enum overrides. |
| `docs/nov_30/sql_drop_list.md` | A hand-written preface (the 12 decisions in §A, taken as best practice at your request) and the generated tables. |
| `infra/scripts/build-dev-replica.sh` | One-token fix (`tr -d ':TZ-'`). |

**Result:** 50 archived tables (49 in the spec + `customer_phone_otps`) plus `identity_verifications` (S2.3); **134 functions dropped in S2.2**, 4 more in S2.3, 36 rewritten, 32 kept; 2 views dropped, 2 rewritten; 2 foreign keys; 43 triggers dropped (38 on archived tables and 3 on kept tables in S2.2, plus 2 in S2.3: `trg_set_listing_high_value` and the one on `auth.users`); 2 policies. The DROP plan is 49 statements (2 foreign keys, 1 views, 2 policies, 41 triggers, 1 functions, 1 tables, 1 types).

**Verification**

- `--check` passes on the real verdicts. Against a deliberately broken copy it reports 11 problems (an undecided function, a stale row, a keep calling a dropped function, a keep naming an archived table, a keep view over a dropped view, a keep trigger on a dropped function, a bad phase); the copy was discarded.
- `--rehearse`: the plan ran inside `BEGIN … ROLLBACK` on `gezalink_s21`, 49 statements, 0 failed; tables 77 → 27, views 5 → 3, functions 206 → 72, 6 triggers and 4 policies left in `public`. The live post-plan scan of objects that still name something removed (25) equals the static analysis (§10) exactly. The replica was unchanged afterwards.
- The first rehearsal **failed 3 of 49** (a broken regex in the rehearsal's own `mobile_listings` rewrite, which exposed that the view chain `mobile_listings → listing_current_deals → listing_promotions` blocks the table drop). That is what turned `mobile_listings` into an S2.2 rewrite in the verdicts.
- `pnpm type-check`, `pnpm lint`, `pnpm test` all exit 0 (mostly turbo cache hits: no TypeScript changed; the api suite skips 340 database-backed tests without a database). `pnpm generate:api` leaves `packages/api-client` and `apps/api` unchanged.
- `verify-legacy-sweep.sh` exits 1 (554 lines) and none of the hits are in files this phase added; it is S2.5's job to give it the v2 term list.

### Deviations from the plan

- **The replica is a second database, `gezalink_s21`, in the existing dev container**, not a rebuild of `gezalink` (stale, and holds the S0.2 rehearsal state). `build-dev-replica.sh` was pointed at it through `DEV_DATABASE_URL`. The script stopped after restoring the schema because its date cutoff re-applies migrations the checked-in dump already contains; I applied the two `20261130*` migrations by hand and recorded all 29. Not fixed here (S2.5 owns the baseline and extraction).
- **More than the plan asked for:** enum types, column readers, v1 status literals, the call graph and the rehearsal. They were needed to make the list trustworthy: the call graph found the callers the text search cannot (`owner_create_listing` → `_set_listing_deal`, `fn_listing_unavailable_cascade` → `_listing_unavailable_cascade`), and the rehearsal found the view chain.
- **The plan says the script outputs `sql_drop_list.md`; it outputs the generated half.** The verdicts and the review decisions are hand-written, so they live in `v2-sql-verdicts.tsv` and the preface. The script replaces only what is between its two markers.
- **The rehearsal's session guard is "one transaction that always rolls back, TEMP tables only"**, not `default_transaction_read_only`: Postgres refuses `CREATE TEMP TABLE` in a read-only transaction.
- **The Stage 1 exit gate has not passed** (`STATUS.md`: "phases done, gate pending"; `MOBILE_MIN_VERSION_MARKETPLACE` is still open). S2.1 is analysis only, so I went ahead; S2.2 onwards should not.

### Decisions taken (detail in `sql_drop_list.md` §A)

You delegated the review ("choose the correct and best practice choice"), so each §A item was decided on that basis and recorded; reverse any of them by editing the verdicts file or the gate below. The ones that change later phases:

- **Gate on S2.6:** `MOBILE_MIN_VERSION_MARKETPLACE` raised, and `infra/scripts/v1-endpoint-usage.sh` showing no meaningful traffic on the 22 compatibility RPCs. Without both, the S2.2 stubs would cut off live builds.
- **S2.2 and S2.3 ship together** in production.
- **S2.2 must also snapshot** `listings`, `profiles` and `system_configuration` whole into `archive_v1` (`*_v1`, in `_manifest`) before S2.3 drops their columns. This is not in the plan.
- **S2.2's rehearsal runs on a replica with data**, not the schema-only one used here.
- **Nine unnamed `system_configuration` columns** are deferred to S2.3, not dropped by assumption.
- Spec corrected: `data-model.md` §1 (`customer_phone_otps` added to the archive list; the non-existent `sub_cities` columns removed).

### Open

- Re-run the script against a freshly extracted replica during the S2.6 pre-flight (it takes seconds) to catch drift between the extraction and production.
- No gate hook yet: `infra/scripts/v2-gates/stage-2.sh` is still the placeholder. Once the replica is part of the gate, `v2-sql-dependencies.sh --check` is the line to add.
- The Stage 1 exit gate has not passed; S2.2 should wait for it.
