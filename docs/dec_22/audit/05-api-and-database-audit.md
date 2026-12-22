# 05. API and database

Full operation list: [05a-api-inventory.md](05a-api-inventory.md).

## API

| Finding | Detail |
|---|---|
| Live v1 writes (SEC-01) | 9 `owner_*` routes, `apps/api/src/rpc/http-map.ts:131-197` |
| Retired stubs still routed (carried AUD-016) | 21 routes answer 410 |
| Implemented, no client | `billing.listMyOrders` (needed: PAY-01), `engagement.listBlockedUsers`, `identity.getProfileBadges`, `listings.create` (the clients use `saveDraft`), `billing.checkout` is unused by the app |
| Consumed but not implemented | none found; contract tests and generated-freshness pass |
| Pagination | contract lists are bounded; the unmarked v1 feed still returns up to 1,000 rows (CLN-02) |
| Untyped v1 responses | by design: return shapes are not generated for RPC routes (`generated.ts` header) |

## Database

- All migrations apply to an empty Postgres 17 after `ci/roles.sql` (run 2026-12-22); migration order test passes.
- `authenticated` table write grants are narrow (`listing_media` DELETE, `property_metadata`, favorites, saved searches, recently viewed, plus column grants on `listings`). Clients cannot run SQL, so they matter only through server code.
- The client-executable `SECURITY DEFINER` writers include the v1 `owner_*` set. That is the concern; the rest check identity or are trigger functions.
- `infra/postgres/extracted/functions.sql` matches the built database for the functions sampled.
- No new schema, index or relationship defect was found. Search indexing (AUD-014) is carried.
- Not checked: production data for orphans or duplicates (no production access).
