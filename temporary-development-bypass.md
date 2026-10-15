# Temporary Development Bypasses

This document tracks temporary environment variables and settings you can use to bypass security measures or external limits during development and testing. **Do not use these flags in production.**

## Portal App

### 2FA (staff login)
Two-factor login is **off by default**: a correct password signs staff in directly. To require the emailed one-time code, set the server-side variable `REQUIRE_2FA=true` (in `apps/portal/.env`, or `infra/env/portal.env` on the server) and restart the portal. Email delivery (`RESEND_API_KEY`, `EMAIL_FROM`) must work first, or logins fail with `502`. `NEXT_PUBLIC_BYPASS_OTP` no longer exists.

## Public Web App
*(No active bypasses documented yet)*

## Public Mobile App
*(No active bypasses documented yet)*

## Partner Mobile App
*(No active bypasses documented yet)*
