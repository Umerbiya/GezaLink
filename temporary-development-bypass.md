# Temporary Development Bypasses

This document tracks temporary environment variables and settings you can use to bypass security measures or external limits during development and testing. **Do not use these flags in production.**

## Portal App

### 2FA / OTP Bypass
Supabase imposes a strict rate limit on sending OTP (One-Time Password) emails (e.g., 3 emails per hour on the free tier). When testing the portal login flow repeatedly, you will likely hit this limit and receive a `502 Bad Gateway` error (`Could not send your verification code. Please try again shortly.`).

To bypass the OTP step and log in securely with just the password in development, you can use the `NEXT_PUBLIC_BYPASS_OTP` environment variable.

1. Open `apps/portal/.env` or `.env.local`
2. Add the following line:
   ```env
   NEXT_PUBLIC_BYPASS_OTP=true
   ```
3. Restart the Next.js development server.

When this is set to `true`, a successful password verification will immediately establish the session and route you directly to the `/dashboard`, completely skipping the email 2FA requirement and avoiding Supabase's email rate limits.

> **Note on Vercel Deployments:** If you are experiencing this on the preview or production Vercel deployment, you can add this variable in your Vercel Project Settings -> Environment Variables. Be sure to remove it or set it to `false` when testing is complete!

## Public Web App
*(No active bypasses documented yet)*

## Public Mobile App
*(No active bypasses documented yet)*

## Partner Mobile App
*(No active bypasses documented yet)*
