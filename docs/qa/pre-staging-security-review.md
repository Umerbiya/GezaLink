# Pre-staging security review — 2026-12-22

The review changed no application code. **Update, 2026-12-23:** findings 1 and 5 are fixed. Finding 5 had been run to its end
and found to be a password takeover. Nothing was committed, deployed or run against production. Findings were reproduced with test
accounts on local scratch databases; SMS and email were stand-ins.

**Verdict:** staging testing can start. There should be a decision on 2–4 before production is released.

**Regression tests:** `packages/api/src/__tests__/auth-remaining-risks.db.test.ts`; for findings 1 and 5 also
`credential-removal.db.test.ts` there and `apps/api/src/__tests__/set-initial-password.db.test.ts`. Cases marked `it.fails` state
the secure behaviour and are open today; vitest flags each one when it starts passing, then change it to `it`.

Status words: **reproduced** = shown by a test; **code** = read in the code, not executed; **theoretical** = needs a condition not
shown here.

## Order of work

| # | Finding | Severity | Status | Migration | Release |
|---|---|---|---|---|---|
| 1 | Unlinking the password lets a session set a new one | High | **fixed** | no | API, portal |
| 2 | Reassigned phone number opens the old account | High | reproduced | yes | API, portal (app optional) |
| 3 | Redis outage removes password and web send limits | High | reproduced | no | API, portal |
| 4 | Web actions lack limits the HTTP routes have, on a normal day | Medium | reproduced | no | portal |
| 5 | Fresh session changes phone or email, then replaces the password | High | **fixed** | no | API, portal, app |
| 6 | Staff: one mailbox is both factors | High impact, needs mailbox | reproduced | yes (TOTP) | portal, API |
| 7 | Abandoned app recovery leaves a temporary password | Low | code | no | API, portal (app later) |
| 8 | Foreign numbers are turned into Ethiopian ones; no overall SMS cap | Medium | reproduced / code | no | API, portal |
| 9 | Google token readable (unlinking now refused) | Low | reproduced | no | API, portal |

## 1. Unlinking the password, then setting a new one — FIXED 2026-12-23

- **Root cause.** Better Auth's `/unlink-account` asks only for a session younger than a day. No client of ours calls it. After the
  password row was removed, `/v1/account/set-initial-password` saw a passwordless account and accepted a new password.
- **Exploitability before the fix.** Reproduced over real HTTP: a session under 15 minutes old, on an account with a password and
  Google, set a new password; the attacker's sign-in worked and the owner's failed.
- **Impact.** Lasting takeover without the current password.
- **Fix.** `hooks.before` in `packages/auth/src/index.ts` refuses `/unlink-account` for every HTTP caller, on both mounts. The same
  run now gets 400 on the unlink, `password_already_set` on the second step, and the owner's password still works. If unlinking is
  wanted as a feature, it needs its own route that asks for the current password or a fresh code.
- **Migration** no. **Release.** API and portal. No app update.
- **Before production.** Real Google sign-in on staging (web and an installed app); only Google's token endpoint was faked here.

This closes one route only. Finding 5 still ends in the same result.

## 2. Reassigned phone numbers

- **Root cause.** A code sent to a number is treated as proof of the account. Nothing records when the number was last proven. The
  login row also keeps a synthetic address built from the first number, even after the owner changes numbers.
- **Exploitability.** Reproduced: (a) the new holder signs in to the old account with a code; (b) sets its password by SMS;
  (c) after the owner moves to another number, the new holder cannot register at all (server error). No attack skill is needed.
  How often carriers here reassign numbers is not known to us; ask the operator.
- **Impact.** The old owner's listings, messages, offers, orders and invoices go to a stranger.

**Ordinary verification and recovery are different questions.** Confirming a number for a signed-in account proves the handset
only. Signing in or recovering by SMS claims an account, and needs more when the number's history is stale.

**Recommended design** (in the Better Auth hooks, so web Server Actions are covered too):

1. Record `phoneProvenAt` on every successful code.
2. Recent (proposed: within 90 days, or a sign-in within 90 days): as today.
3. Stale: a code alone gives no session and no password reset. Ask for the password, or a code to the verified email.
4. "I can't do that": either support verifies identity, or the person says this is a new account. Then the number is removed from
   the old account (the old account is kept, never deleted), its synthetic address is rewritten, and a new account is created.
5. When the owner changes numbers, rewrite the synthetic address at once (fixes c).
6. Tell the old owner by verified email whenever a number is detached.

**Cost to legitimate users.** A dormant, phone-only account with no password cannot be told apart from a new holder of the number.
Those people will need support. Prompting users to add a password or email now shrinks that group.

- **Migration.** Yes: `ba_user."phoneProvenAt"`, backfilled from `lastSignInAt`; a data step for synthetic addresses that no longer
  match the account's number.
- **Release.** API and portal. Installed apps show the server's refusal as an error; a guided screen needs an app update.
- **Before production.** Stale and recent accounts, password and email step, new-account path, support path, installed app.

## 3. Redis outage

- **Root cause.** `slidingWindowAllow` answers "allowed" on error unless the rule is `failClosed`. Web Server Actions never pass
  that, and call `auth.api` directly, which also skips Better Auth's in-memory limiter.
- **Exploitability.** Reproduced with Redis unreachable: 25 wrong web passwords in a row, unlimited web code texts, and the HTTP
  password window allowing guesses from changing addresses. Needs an outage (or someone able to cause one).
- **Already holds.** Each code dies after 3 wrong tries; HTTP send routes refuse; staff sign-in refuses.
- **Impact.** Password guessing and SMS cost for as long as the outage lasts.
- **Fix.** (1) When Redis errors, fall back to a small in-process window for password, code, recovery and send keys; do not simply
  refuse, which would lock everyone out. (2) Send costs stay fail-closed, in the web actions too. (3) Make the web actions use the
  same table as the HTTP routes (also fixes 4). (4) Alert on Redis errors. Limits are then per replica during an outage.
- **Migration.** No. **Release.** API and portal.
- **Before production.** Stop Redis on staging: sign-in still works, guessing and sending are limited, staff re-entry is limited.

## 4. Web actions on a normal day

- **Root cause.** Two limit paths: `authRequestAllowed` for HTTP, `checkRateLimit` for Server Actions, with fewer windows.
- **Exploitability.** Reproduced: one caller sent reset codes to 35 numbers and sign-up codes to 35 email addresses; one caller
  tried 105 accounts with no refusal; web code requests skip the 10-a-day number limit (by code, about 400 a day are possible).
- **Impact.** SMS and email bills, email reputation, password spraying.
- **Fix.** One table for both, with per-IP and daily windows. **Migration** no. **Release** portal.
- **Before production.** The four marked tests pass; a normal sign-up and recovery on shared mobile addresses is not blocked.

## 5. Changing the phone or email, then the password — FIXED 2026-12-23

**Was:** a session under 15 minutes old could replace the password without knowing it (reproduced over HTTP and in tests), by
attaching its own phone number and resetting by SMS, or by moving a phone or unverified-email account to its own email.

**Now:** changing or adding a phone number, or changing an unverified or placeholder email, also needs the current password. An
account with no password gets a code at the email or phone it already has (`POST /identity-proof/send-code`,
`packages/auth/src/identity-proof.ts`). The 15-minute rule still applies. Two related doors were closed: the app's first-password
route now refuses an account that has Google or a proven email (a session could make a password there and present it as proof),
and `/update-user` refuses `phoneNumber` over HTTP. Both chains were re-run over real HTTP on both mounts and are refused.

**Installed apps** send neither a password nor a code, so changing or adding a phone number fails there until they update. They
show the server's sentence, which says to update the app. **Release the server and the app update together if you can.**

| Change | What a stolen session needs today | Owner told? |
|---|---|---|
| Password change | current password, limited per account | no (`/change-password`, reproduced) |
| Password recovery | a code to the phone or email | by email only; phone-only never |
| Phone change | under 15 minutes, and the password or a code to the old email or phone | no |
| Email change, verified | approval from the current inbox | yes |
| Email change, unverified | under 15 minutes, and the password or a code to the phone | no |
| First password (app) | under 15 minutes; phone sign-up with no password only | no |
| Delete account (code) | under 5 minutes, or password re-entry | not checked |

**Still open:**

- Notify the old phone and email on password, phone, email and sign-in-method changes, and end other sessions on a phone change.
  Neither happens today. New in-app notices need a migration.
- A passwordless phone account (sign-up stopped after the SMS code) can still be given its first password by a session under 15
  minutes old: that is the sign-up step itself.
- Someone who lost the old email and has no password, or forgot it and cannot reset it, needs support to change the number.

## 6. Staff recovery and second factor

- **Root cause.** Password reset and the sign-in code both go to the staff mailbox. An SMS reset also sets a staff password.
- **Exploitability.** Reproduced: mailbox access alone replaces an admin's password; the code then arrives in the same mailbox.
  Also (code): promoting a user re-stamps their existing sessions instead of ending them, so a password-only session becomes a
  staff session.
- **Impact.** Full console: payments, suspensions, private documents.
- **Fix.** TOTP with one-time backup codes (Better Auth `twoFactor`), enrolled before first staff access; passkeys later. Lost
  factor: another admin resets it, with re-authentication and an audit row, and two admins always exist. Keep the password and
  email steps until everyone has enrolled. Refuse SMS reset for staff. End sessions on promotion.
- **Migration.** Yes (factor table and user column). **Release.** Portal and API; no app.
- **Before production.** Enrol, sign in, backup code, admin reset, no way in with mailbox alone.

## 7. App recovery temporary password

- **Root cause.** The installed app resets to a `Math.random` password, signs in with it, then changes it on the next screen.
- **Exploitability.** Theoretical: guessing it is impractical with the limits, and the phone's random state is not exposed. The
  confirmed behaviour (from code) is that it stays as the password if the screen is abandoned, and the owner does not know it.
- **Impact.** Low: the account keeps a password nobody chose.
- **Fix that works with installed apps.** When a reset sets a value in the app's temporary format, note it in `ba_verification` with
  a 15-minute expiry. `changePassword` clears the note; after expiry the password sign-in refuses it. The owner is not locked out:
  "Forgot password" works again, and code sign-in is unaffected.
- **Proper fix (app update).** One screen for code and new password, a single reset call, then sign in. No temporary password.
- **Migration** no. **Before production.** Finish, abandon, and retry after expiry on an installed build.

## 8. SMS

Current limits on HTTP routes: 3 per number per 10 minutes, 10 a day, 30 per IP per hour; fail-closed. Web: see 4. No overall cap,
no alert.

- **Foreign numbers (reproduced).** `normalizeMsisdn` prefixes 251 to any number not starting with 251 or 0, so `+44…` is texted as
  `+25144…`. No provider path can reach a foreign number. This corrects the earlier note: foreign premium numbers are not a pumping
  route, and foreign users cannot receive codes today.
- **Recommendation.** Refuse non-`+251` numbers with a clear message and point to email sign-up. It excludes nobody who can receive
  a code now. To support diaspora later: keep the country code, allow chosen countries, with a lower cap for each.
- **Also.** A global daily and hourly cap with an alert at about 60%; per-IP limit on distinct numbers; a prepaid balance or spend
  cap at the provider; a daily report from `notification_logs` (`auth_otp`). A global cap can itself be used to block sign-ups, so
  set it well above normal use.
- **Not checked.** Which provider production uses and what spend control it has.
- **Migration** no (check first for stored non-`+251` numbers). **Release** API and portal.

## 9. Google sign-in

| Area | Result |
|---|---|
| Linking to an existing account | Refused when the local email is unverified (library default; code, not tried with Google) |
| Account planted on someone's email before they arrive | First code sign-in removes its methods and sessions (reproduced, holds) |
| Staff | Google gives no staff session (code) |
| Unlinking | Refused since 2026-12-23 (finding 1) |
| Tokens | A session can read the Google access token (reproduced); tokens are stored unencrypted (code) |
| Revocation | Ending our sessions does not revoke the grant at Google (code) |

- **Impact.** Low: sign-in scopes only (name, email, picture).
- **Fix.** Refuse `/get-access-token`, `/refresh-token` and `/account-info` over HTTP (no client calls them);
  turn on `account.encryptOAuthTokens` after checking existing rows still read.
- **Migration** no. **Before production.** Real Google sign-in on web and on an installed app, new and existing account. Nothing
  about Google has been exercised live.

## Production checks to run first (read-only)

Phone numbers not starting `+251`; numbers stored in two spellings; accounts whose synthetic address differs from their number;
accounts with both a password and Google; dormant phone-only accounts with no password or verified email (sizes finding 2).
