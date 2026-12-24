# Phase 3: ID and licence verification on the web (WEB-02)

The server side and the admin review screen exist. Only the member's screen is missing.

## 3.1 Server actions
- Add `listMyVerificationsAction` and `submitVerificationAction` to `packages/api/src/modules/identity/actions.ts` over the existing services.
- Upload the photo through the server, as the receipt upload does (`uploadReceiptAction`). This avoids opening the private bucket to browsers.

## 3.2 Page `/account/verification`
- Shows each verification (phone, ID, licence) with its status, the reason for a rejection and the expiry date.
- Form for an ID (individuals) or a business licence (agencies). Field rules are pinned by `verification-rules.json`; reuse that fixture.
- Behind `v2_verification`, with a sidebar link under the same flag.

## 3.3 Links
- Point the web side of the five `verification.*` notices at the new page: update `lib/notification-link.ts`, then `pnpm --filter @Gezalink/api generate:notification-links`.
- Replace "in the Gezalink app" in the dashboard and agency form with a link to the page. Hide these notices while the flag is off.

## 3.4 Switch on (owner)
- Needs a moderator who will work `/admin/verifications`.

**Done when** an ID submitted on the web is approved in the admin console and the badge shows on the member's listing.
