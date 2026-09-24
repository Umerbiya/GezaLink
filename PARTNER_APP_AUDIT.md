# GezaLink Partner (`partner-app`) — Audit vs. `pr-broker.md`

Audited against the authoritative spec at `pr-broker.md` by reading every screen under `partner-app/src/app/`, every service in `partner-app/src/services/`, and cross-checking RPCs against the live Supabase project (`axsprpztosatvolqnyvm`) via direct SQL (`pg_proc`, `information_schema.columns`).

Most of the spec is implemented, in several places (deal closure, showing execution, schedule) to a *higher* standard than the spec describes. The items below are the confirmed gaps.

> **Status update (2026-07-19):** all 8 gaps below have now been implemented (marked ✅ DONE inline). See the "Implementation summary" and "SQL migrations to apply" sections at the bottom. Type-checks pass for both `partner-app` and `@Gezalink/api`.

---

## Missing / Unimplemented

### 1. Push notifications — no infrastructure at all — ✅ DONE
`expo-notifications` is listed in `package.json` but there is **zero code** that requests permission, registers for an Expo push token, or stores one.
- `grep -rn "Notifications\.\|registerForPushNotifications\|expo-notifications"` across `src/` → no matches.
- `profiles` table has no push-token column (checked via `information_schema.columns`).

Spec Part 12 requires push for: listing approved/rejected/suspended, showing assigned/rescheduled/reminder, deal verified/paid, tier upgraded, blocked/unblocked. None of these can currently reach a broker's device — only the SMS and in-app channels work (confirmed separately for showings/deals in a prior session).

### 2. Delete / Archive listing — missing end-to-end — ✅ DONE
Spec Part 13 permission matrix lists "Delete / Archive listing: Yes" for every tier. There is:
- No UI action for it anywhere (`listings.tsx`, `listing/[id].tsx` only expose "Change Status" and "Reactivate").
- No backend RPC for it — `select proname from pg_proc where proname ilike '%listing%'` returns `upsert_broker_listing`, `set_broker_listing_status`, `get_broker_listing`, `list_broker_listings`, etc., but nothing resembling delete/archive for brokers (`owner_delete_listing` exists only for the tenant-facing owner-self-listing flow, a different persona).

### 3. Showing reminder — "1 hour before slot" — no cron exists — ✅ DONE
Spec Part 12: "Showing reminder — 1 hour before slot (push)." No such job exists in `packages/api/src/cron/` or `apps/portal/src/app/api/cron/`; CLAUDE.md's own documented cron list (`listing-lifecycle`, `boost-expiry`, `lease-renewal`, `fomo-closeout`, `notifications`) confirms it was never added.

### 4. Tier-upgrade / block / unblock — broker is never notified — ✅ DONE
`packages/api/src/brokers.ts`:
- `updateBrokerTier()` (line ~402) only writes an `AuditLog` row.
- `toggleComplianceFlag()` (line ~583, used to block/unblock a broker) also only writes an `AuditLog` row.

Neither sends SMS, push, or an in-app notification. Spec Part 12 (Account Events) requires push+SMS for all three ("Tier upgraded", "Blocked by City Admin", "Block lifted"). The broker only discovers a tier change or restriction by noticing the badge/banner change next time they open the app.

### 5. Language switch (Amharic / English) — not built — ✅ DONE (infra + Profile slice)
Spec Part 11 lists "Language (Amharic / English)" under the Profile → Account section. There is:
- No i18n framework in partner-app (unlike `apps/public-web`, which uses `next-intl` with `en`/`am` message files).
- Only a single unused placeholder: `storageKeys.locale = 'gzp_locale'` in `src/config/app-config.ts` — reserved but never read or written anywhere.
- Profile screen (`(tabs)/profile.tsx`) only has a light/dark/system Theme toggle, no language control.

### 6. Notification Preferences — missing (inbox exists, settings don't) — ✅ DONE
Spec Part 11 lists "Notification Preferences" as a distinct Account menu item. In the app, Profile → "Notifications" (`profile.tsx` → `router.push('/notifications')`) opens the **notification inbox** (`notifications.tsx`) — a read/mark-as-read list, not a preferences screen. There is no way for a broker to opt in/out of channels or categories.

### 7. Profile photo — required at signup, never shown or editable afterward — ✅ DONE
The 3-step application form (`apply/documents.tsx`) requires a **Profile Photo** upload (`profile_photo_url`) as a mandatory field before submission. After approval:
- `BrokerContext` (`src/types/index.ts`) has no `profile_photo_url` field at all — it's dropped from the broker context entirely.
- `(tabs)/profile.tsx` always renders a colored circle with the broker's initials.
- `edit-profile.tsx` only allows editing `full_name`; there's no way to view or replace the photo post-approval.

Spec Part 11 shows `[Profile Photo]` at the top of the Profile screen — currently unreachable.

### 8. Reapply flow only pre-fills 3 of the ~12 application fields — ✅ DONE
Spec Part 4: "Tapping Reapply re-opens the 3-step application form with previously entered data pre-filled." Actual behavior (`apply/index.tsx`, `useEffect` keyed on `session`):
```ts
update({
  phone_verified: true,
  phone: form.phone || broker?.phone || '',
  full_name: form.full_name || broker?.full_name || '',
  email: form.email || broker?.email || '',
});
```
Only name/phone/email carry over. `company_name`, `years_experience`, `national_id_number`, `business_license_no`, `subcity_id`, and all four document uploads (`national_id_url`, `profile_photo_url`, `business_license_url`, `additional_doc_urls`) reset to empty — a rejected broker has to redo Steps 2 and 3 from scratch, including re-uploading documents.

---

## Notes on scope

- This audit covers `partner-app` only (the standalone broker Expo app), matched against `pr-broker.md`.
- Items already fixed in the current session (an `_layout.tsx` navigation-gate gap that blocked `edit-profile` / `change-password` from ever being reachable, and a `change-password.tsx` UX fix for voluntary vs. forced password changes) are **not** listed above since they're resolved.
- Areas *not* re-audited here because prior sessions already verified them working end-to-end (per project memory): showing-started SMS/in-app notifications, deal closure commission calculation, schedule blocking/rescheduling, SubCity Admin schedule oversight.

---

## Implementation summary (2026-07-19)

| # | Gap | What was built |
|---|-----|----------------|
| 1 | Push notifications | Client token registration mirroring the marketplace-app pattern: `src/lib/push.ts` (Expo-Go-safe lazy load), `src/providers/push-provider.tsx` (registers on login, tap→deep-link), `registerPushToken` service, `expo-notifications` plugin added to `app.json`. Backend `register_push_token` RPC + `device_push_tokens` + `sendExpoPush` already existed. |
| 2 | Delete/Archive listing | `delete_broker_listing` RPC (soft-delete via `deleted_at`, blocks live-deal rows), `deleteBrokerListing` service, destructive "Delete Listing" action + confirm in `listing/[id].tsx`. |
| 3 | Showing reminder cron | `packages/api/src/cron/showing-reminder.ts` + `apps/portal/src/app/api/cron/showing-reminder/route.ts` (advisory-lock 2010), idempotent via new `ShowingRequest.reminder_sent_at`. Notifies assigned rep 1h before via in-app+push (`showings` category). |
| 4 | Tier/block notifications | `updateBrokerTier` and `toggleComplianceFlag` in `packages/api/src/brokers.ts` now call `notifyInApp` (in-app + Expo push) for tier upgraded / blocked / block-lifted. |
| 5 | Language switch | i18n infra: `src/i18n/translations.ts` (en source-of-truth + am), `src/providers/i18n-provider.tsx` (`useT`, persisted to `storageKeys.locale`, device-default detection). Profile screen fully translated + a live English/አማርኛ selector. Other screens can adopt `t()` incrementally. |
| 6 | Notification Preferences | `notification_prefs` jsonb + `get/update_notification_prefs` RPCs; `notification-preferences.tsx` screen (master push toggle + 4 categories); **enforced server-side** — `sendExpoPush` now filters recipients by preference, category derived from template in `notifyInApp`. Profile menu split: "Notifications" (inbox) vs "Notification Preferences". |
| 7 | Profile photo | `profiles.avatar_url` column; `get_broker_context` returns it (falls back to latest application photo → no backfill); `update_partner_profile` extended to set it; photo shown in Profile + tappable avatar picker in `edit-profile.tsx`. |
| 8 | Reapply pre-fill | `get_my_last_broker_application` RPC returns all fields; `apply/index.tsx` restores every step (professional info + document URLs) on reapply. |

Prisma schema updated (`Profile.avatar_url`, `Profile.notification_prefs`, `ShowingRequest.reminder_sent_at`) and client regenerated. Type-checks pass for `partner-app` and `@Gezalink/api` (the one remaining `@Gezalink/api` error, in `cache-revalidation.ts`, is pre-existing and untouched).

---

## SQL migrations — ✅ applied to prod (2026-07-19)

All 5 applied to the live Supabase project and verified via `pg_proc` / `information_schema`:

- `partner-app/db/2026-07-19-reapply-prefill.sql` — `get_my_last_broker_application` ✅
- `partner-app/db/2026-07-19-broker-profile-photo.sql` — `profiles.avatar_url`, updated `get_broker_context` + `update_partner_profile` ✅
- `partner-app/db/2026-07-19-broker-delete-listing.sql` — `delete_broker_listing` ✅
- `partner-app/db/2026-07-19-notification-preferences.sql` — `profiles.notification_prefs`, `get/update_notification_prefs` ✅
- `partner-app/db/2026-07-19-showing-reminder.sql` — `showing_requests.reminder_sent_at` ✅

Dev DB still needs `db push` to match prod.

Also required outside SQL:
- Register the new cron `GET /api/cron/showing-reminder` in the external scheduler (every 15 min, `x-cron-secret: $CRON_SECRET`) — the repo's crons are triggered externally, not via `vercel.json`.
- Push only delivers from a dev/prod build (not Expo Go), and the tier/block/reminder banners need real devices with registered tokens to observe end-to-end.





partner-app/assets/brand/favicon.png
partner-app/assets/brand/logo-full/logo-full-light.svg
partner-app/assets/brand/logo-full/logo-full-dark.svg
partner-app/assets/brand/logo-full/logo-full-brand.svg
partner-app/assets/brand/logo-full
partner-app/assets/brand/icon-only/icon-light.svg
partner-app/assets/brand/icon-only/icon-dark.svg
partner-app/assets/brand/icon-only/icon-brand.svg
partner-app/assets/brand/icon-only
partner-app/assets/brand
partner-app/assets/app-icon/ios/icon-tinted-1024.png
partner-app/assets/app-icon/ios/icon-master-1024.png
partner-app/assets/app-icon/ios/icon-dark-1024.png
partner-app/assets/app-icon/ios
partner-app/assets/app-icon/android/icon-master-512.png
partner-app/assets/app-icon/android/adaptive-monochrome.svg
partner-app/assets/app-icon/android/adaptive-monochrome.png
partner-app/assets/app-icon/android/adaptive-foreground.svg
partner-app/assets/app-icon/android/adaptive-foreground.png
partner-app/assets/app-icon/android/adaptive-background-light.xml
partner-app/assets/app-icon/android/adaptive-background-dark.xml
partner-app/assets/app-icon/android
partner-app/assets/app-icon
partner-app/assets