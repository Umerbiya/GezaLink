# TODO — v2

## Staff 2FA: deploy-time items still open

Mandatory 2FA for the staff roles (`admin`, `moderator`, `finance`) is live in code: see `packages/auth/src/two-factor-policy.ts`, the `session.create.before` hook, `login-lockout.ts` and `boot-env.ts`. Only operations remain:

- [ ] Email delivery works on the portal host (`RESEND_API_KEY`, `EMAIL_FROM`). Otherwise the staff roles cannot sign in at all (logins fail with 502).
- [ ] `REDIS_URL` is set on the portal host. The portal refuses to start in production without it.
- [ ] Revoke existing sessions of the staff roles at deploy (`revokeAllSessions(profileId)` from `@Gezalink/auth/admin`). Sessions minted before the change stay valid up to 7 days otherwise.

## Launch content sign-off (dec-13 R6.5, AUD-026, AUD-027)

Owners and dates below are **proposed placeholders** (owner: the repo owner, due 2026-12-26); replace them with the real names. The code side waits on items 1 and 2: the reviewers' fixes are copy only and the i18n parity tests must stay green.

- [ ] 1. **Amharic review sheet signed by a native speaker.** Owner: the repo owner (reviewer name: TBD). Due 2026-12-26. Fill the Sign-off block in `docs/nov_30/amharic_review.md` (reviewer, date, rows reviewed, result, and the commit that applied the corrections). Also decide the five term pairs at the top of that sheet.
- [ ] 2. **Terms and privacy read by a lawyer, both languages.** Owner: the repo owner (lawyer name: TBD). Due 2026-12-26. Record here the lawyer's name and the date of the confirmation: `Confirmed by: ____ on ____`. The English text is a draft written from what the code does and is not legal advice.
- [x] 3. **Support mailbox confirmed.** `support@gezalink.et` exists and receives mail; confirmed final by the owner on 2026-12-19 (DEC-6). Constants: `apps/portal/lib/site-config.ts` `SUPPORT_EMAIL`, `marketplace-app/src/config/app-config.ts` `supportEmail`.
- [ ] 4. **Social and store URLs.** Owner: the repo owner. Due 2026-12-26 for the stores.
  - [x] Social URLs filled on 2026-12-19 (Telegram, Facebook, Instagram, TikTok, X) in `SOCIAL_LINKS`.
  - [ ] Google Play and App Store URLs: the apps are not published yet. When each listing is live, paste its URL into `APP_STORE_LINKS` in `apps/portal/lib/site-config.ts` (`null` hides the badge; do not use a placeholder URL).
