# Temporary Development Bypasses

This document tracks temporary environment variables and settings you can use to bypass security measures or external limits during development and testing. **Do not use these flags in production.**

## Portal (`apps/portal`: admin console and public marketplace)

### 2FA (staff login)
Two-factor login is **mandatory for the three staff roles** (`admin`, `moderator`, `finance`) and cannot be switched off: their sessions can only come from the emailed-code step, after the password was verified. Email delivery (`RESEND_API_KEY`, `EMAIL_FROM`) must work first, or logins fail with `502`, and for the staff roles that means no one can sign in. In production the portal also refuses to start without `REDIS_URL` (rate limiting and the 5-failures/15-minutes account lockout depend on it).

## Mobile app (`marketplace-app`)
*(No active bypasses documented yet)*
