# Phase 2: add a listing on the web

The wizard is built and works. What is missing is a way to verify a phone, and the release.

## 2.1 Verify a phone on the web (WEB-01)
- A section on `/account/profile`: enter the number, receive a code, confirm. Same calls as the app (`sendMyPhoneOtp`, `verifyMyPhoneOtp` in `marketplace-app/src/services/auth-service.ts`), with `updatePhoneNumber: true`.
- The server may answer `password_required` or `code_required` before it accepts a new number. Handle both, as `verify-otp-view.tsx` does. That server work is in the working tree and **must be committed first**.
- `/api/auth` already applies the rate limits.
- Tests: a verified number shows as verified and unlocks Call and WhatsApp; a number in use is refused; a wrong code is refused.

## 2.2 Stop sending people to the app
Replace `OwnerAppCta` with a link to the profile page's email and phone confirmation in:
- the dashboard's phone notice, the wizard's review step, the contact panel and the Message button.

Two places need different handling:
- The licence notice in the agency form is phase 3. Until then, hide it while `v2_verification` is off.
- The wizard's flag-off page stays as the fallback, without the "Ask for the app link" button while no store link exists.

## 2.3 Hide the entry points while the flag is off
- With `v2_listing_wizard` off, hide "Create a listing" and "Edit" on the dashboard, and say listing opens soon.

## 2.4 Browser test
- Run `e2e/registration-and-lister.spec.ts` with the flag on. Add: submit with a verified email only, edit a live listing, resubmit a rejected one, and the whole wizard at 390 px in Amharic.

## 2.5 Release (owner)
1. Confirm that dec-22 stage 1 (SEC-01, the old write paths) and migrations up to `20261231130000` are on production. **Do not switch the wizard on before SEC-01 is live**: without it a lister can change a live listing with no review.
2. Confirm photo upload against the real storage bucket on staging.
3. Confirm someone is reviewing the moderation queue.
4. In `/admin/flags`, switch `v2_listing_wizard` on for one test account, publish a listing, then switch it on for everyone.

**Undo:** switch the flag off. Drafts and submitted listings stay.

**Done when** a new member registers, publishes and edits a listing on a phone browser without help.
