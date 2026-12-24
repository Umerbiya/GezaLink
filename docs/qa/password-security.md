# Password and account-recovery security fix — 2026-12-22

Not committed, not deployed. Verified on a local database and a local production build; SMS, email and storage were stand-ins.

## What was wrong (each reproduced by a failing test before the fix)

| # | Severity | Flaw |
|---|---|---|
| 1 | Critical | `setNewPassword` (portal Server Action) set a new password for any signed-in session. |
| 2 | Critical | `completeRegistration` did the same. |
| 3 | Critical | A session could attach a new phone number (`/phone-number/verify`, `updatePhoneNumber`), then reset the password with it. |
| 4 | High | A session could move the email of an account with no verified email (`/change-email`), then reset by email. |
| 5 | Medium | `/v1/account/set-initial-password` accepted a session of any age on a passwordless account. |
| 6 | Medium | `/list-sessions` returned other sessions' tokens. |
| 7 | Medium | `/change-password` left other devices signed in unless the client asked. |
| 8 | Medium | `/sign-up/email` was open and unused: it created accounts for any unproven address, including another person's synthetic phone address. |
| 9 | Low | No limit on password guesses at the staff re-entry dialog; the web OTP action limited texts per caller, not per number. |

Root cause of 1–5: a signed-in session was treated as proof of identity.

## Rules now

| Case | What it takes |
|---|---|
| Change a known password | The current password. Other sessions end. |
| Staff account settings | Password re-entered in the last 5 minutes (unchanged). |
| Web: finish registration / forgot password | A proof created only by a one-time-code check: bound to that session, single use, 15 minutes. |
| Web emailed reset link / invite | Unchanged: single use, expires (1 hour / 7 days). |
| App: first password | A sign-in in the last 15 minutes and no password yet. |
| App: forgot password | Unchanged: the code resets the password. |
| New phone number | A sign-in in the last 15 minutes. |
| New email, current one unverified | A sign-in in the last 15 minutes. With a verified email the current inbox approves. |

## Second audit (2026-12-22)

The first round of fixes was audited by attacking the running endpoints. These were reproduced, then fixed:

| # | Severity | Flaw |
|---|---|---|
| 10 | Critical | The recent-sign-in checks of flaws 3 and 4 did nothing for `Authorization: Bearer` requests: `hooks.before` runs before the bearer plugin, saw no session and let the request through. |
| 11 | Medium | A revoked session with its cached cookie could still edit the profile, mint a token and pass server reads for up to 5 minutes. |
| 12 | Medium | A form-encoded `/sign-in/email` on the portal skipped the per-account guess limit. |
| 13 | Medium | A session could guess the current password with only per-IP limits (`/verify-password`, `/change-password`). |

A rule for new gates: a `hooks.before` check must resolve the session with `sessionBeforePlugins` (`packages/auth/src/index.ts`) and
refuse when it gets none. `getSessionFromCtx(ctx)` there is blind to bearer requests.

## Still open

See `pre-staging-security-review.md`. Two takeover paths were closed on 2026-12-23: `/unlink-account`, and changing the phone or
unproven email from a fresh session (both now need the current password, or a code to the existing email or phone). It also
corrects the note below on foreign numbers (they are rewritten with 251 and never reach the foreign handset).

- No notice is sent when the phone number changes, and other sessions stay signed in.
- App recovery sets a temporary password made with `Math.random`; if the reset screen is abandoned it stays. Needs an app change.
- When Redis is down, limits that send no message allow the request, including the current-password limit. A code still allows 3 tries.
- A phone number reassigned by the carrier opens the old account, by a sign-in code as well as by recovery.
- `/phone-number/send-otp` accepts any country's number. Per number and per IP limits apply, with no overall cap.
- Staff password reset and the staff second factor both go to the same mailbox.
- The live event stream stays connected after revocation; it carries no data, only "refetch".
- A session holder can still read its own Google access token.
