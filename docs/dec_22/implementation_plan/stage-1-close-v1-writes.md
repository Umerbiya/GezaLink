# Stage 1: close the v1 write paths (P0)

## 1.1 Stub the nine functions (SEC-01)
- New migration: replace `owner_create_listing`, `owner_update_listing`, `owner_submit_listing`, `owner_renew_listing`, `owner_delete_listing`, `owner_delete_listing_media`, `owner_delete_listing_video`, `owner_set_primary_media`, `owner_set_media_order` with `RAISE EXCEPTION 'gone_upgrade_required'` (same signatures; follow `20261227120000_v2_retire_legacy_media_rpcs`). Check every overload.
- Keep the routes so old builds get HTTP 410; re-extract the SQL surface and run `pnpm generate:api`.
- Update `registry.test.ts`, `partner-removed.test.ts`, `idor-sweep.test.ts`; add database tests repeating the three reproductions in [06](../audit/06-security-audit.md), expecting `gone_upgrade_required`.
- Before stubbing, grep portal, app and imports once more, and check the usage log for real callers.
- **Done when:** those tests pass and the full suites stay green. Size S. Release as its own window.

## 1.2 Check production for misuse (read only; owner approves)
- From API logs: any `endpoint_called` line for the nine routes (sampled, so absence is not proof).
- Query active listings whose `updated_at` is after their last approval and which have no revision; a moderator reviews them. Re-check `ranked_at` values that do not match a publish or a boost.
- **Done when:** the result is recorded, including "nothing found".

## 1.3 Make this class of gap fail CI (TEST-01)
- Database test: list functions executable by `anon` or `authenticated` that write, and compare with an explicit allow-list with a reason per entry. Also assert each v1 RPC route is either a stub or on the list.
- **Done when:** adding an unlisted writer fails the test.

## 1.4 Validate the avatar key (SEC-02)
- `update_my_avatar` accepts only null or `avatars/<auth.uid()>/...`. Check what Google sign-in stores in `avatar_url` first (it does not use this function, so it should be unaffected). Database test for an external URL and another user's key.
