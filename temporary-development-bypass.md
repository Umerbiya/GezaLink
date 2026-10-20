# Temporary Development Bypasses

This document tracks temporary environment variables and settings you can use to bypass security measures or external limits during development and testing. **Do not use these flags in production.**

## Portal App

### 2FA (staff login)
Two-factor login is **mandatory for `super_admin`, `city_admin` and `city_finance`** and cannot be switched off: their sessions can only come from the emailed-code step, after the password was verified. For every other staff role it is **off by default**; to require the emailed one-time code for them too, set the server-side variable `REQUIRE_2FA=true` (in `apps/portal/.env`, or `infra/env/portal.env` on the server) and restart the portal. Email delivery (`RESEND_API_KEY`, `EMAIL_FROM`) must work first, or logins fail with `502`, and for the three mandatory roles that means no one can sign in. In production the portal also refuses to start without `REDIS_URL` (rate limiting and the 5-failures/15-minutes account lockout depend on it). `NEXT_PUBLIC_BYPASS_OTP` no longer exists.

## Public Web App
*(No active bypasses documented yet)*

## Public Mobile App
*(No active bypasses documented yet)*

## Partner Mobile App
*(No active bypasses documented yet)*
