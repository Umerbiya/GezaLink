# 06. Security

## SEC-01 (P0): v1 listing writes bypass moderation, checks, payment and ranking

**Where:** functions in `packages/database/prisma/migrations/00000000000000_baseline/migration.sql` (create :1139, delete media :1260, renew :1461, submit :1627, update :1660); routes `apps/api/src/rpc/http-map.ts:131-197`. All are executable by `authenticated`.

**Who can do it:** any active member, on their own listings, with their normal session token. Not cross-user: each function checks ownership and `idor-sweep.test.ts` passes.

**Reproduction** (throwaway database, `SET ROLE authenticated`, rolled back):

1. An `active` listing: `owner_update_listing` changed the title to one containing a phone number, price 10,000 → 999,999, apartment/rent → house/sale. Status stayed `active`, `listing_revisions` had 0 rows.
2. `owner_renew_listing` reset `ranked_at` to now; `listing_boosts` had 0 rows.
3. A draft with no verified phone and `billing_enforce = true`: `owner_submit_listing` moved it to `pending_review` with no `listing.review` job.

**Exposure:** dec-13 R5.6 deployed these routes and migrations to production. **Not probed on production.**

**Remediation:** replace the nine functions with `gone_upgrade_required` stubs, as `20261227120000_v2_retire_legacy_media_rpcs` did. Then review production listings for edits made this way. The app is unpublished (`site-config.ts:38-46`), so no public build should depend on them; confirm with the usage log (`infra/scripts/v1-endpoint-usage.sh`).

## SEC-02 (P3): avatar accepts any string

`update_my_avatar` stores its argument unchecked (baseline `:1874`), and `resolveMediaUrlWith` passes absolute URLs through (`api-client/src/shared/media-url.ts:16`). A member can point their avatar, shown to chat counterparts, at an external server. The portal's CSP and image host lock may block it on web; the app would load it. Require a key under `avatars/<own id>/`.

## DEP-01 (P3, needs verification): dependency advisories

`pnpm audit --prod`: 105 (4 critical, 31 high, 65 moderate, 5 low). The critical ones are in `cross-spawn`, `tinypool` and `vite`, all in build or test chains (via `prisma`'s dev server or `better-auth`'s `vitest` peer). Candidates that run in production: `nodemailer` 7, `unzipper` via `exceljs` (import, flag off, Admin only), `zod` 3 in `apps/api`, `source-map-js`. Reachability was not proven. The mobile project was not audited.

## Checked, no new finding

Cross-user access sweep and permission-matrix tests (pass); upload keys minted server-side and re-checked at attach (`modules/listings/media.ts:197-211`); staff 2FA; contact numbers absent from listing reads; auth rate limits on both `/v1/auth` and the new `/api/auth` alias (same handler). CORS, CSP and money-table grants were not re-reviewed (S7.1 and dec-13 covered them).
