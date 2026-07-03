# Auth OTP delivery setup (B1)

Enables real phone + email OTP for KirayLink (project.md §2.6.6). The client
(`marketplace-app`) already handles both channels and native code autofill; what
remains is **Supabase configuration**, which must be done in the dashboard.

Current state (as probed 2026-07-02):

- `external.email = true`, `mailer_autoconfirm = false` → email works, but the template
  must send a **code**, not just a magic link.
- `external.phone = false`, `sms_provider = twilio` → **phone OTP is off** and Twilio is a
  poor fit for Ethiopian numbers. Use the Send SMS hook below instead.

---

## 1. Phone OTP via a local gateway (Send SMS hook)

1. **Deploy the hook function** (from repo root):
   ```bash
   supabase functions deploy send-sms-hook --no-verify-jwt
   ```
   `--no-verify-jwt` is required: auth hooks are authenticated by the hook secret, not a user JWT.

2. **Set the gateway secrets** on the function:
   ```bash
   # Africa's Talking (default provider)
   supabase secrets set SMS_PROVIDER=africastalking \
     AT_API_KEY=<your_at_api_key> AT_USERNAME=<your_at_username> AT_SENDER=<optional_sender_id>

   # …or SMS Ethiopia (dedicated provider — raw token sent in the "KEY" header):
   #   supabase secrets set SMS_PROVIDER=smsethiopia SMS_ETHIOPIA_API_KEY=<your_api_key>
   #   # SMS_ETHIOPIA_API_URL is optional; defaults to https://smsethiopia.et/api/sms/send

   # …or a generic HTTP gateway instead:
   #   supabase secrets set SMS_PROVIDER=http SMS_GATEWAY_URL=<url> SMS_GATEWAY_TOKEN=<token>
   ```

3. **Enable phone auth + wire the hook** in the dashboard:
   - Auth → Providers → **Phone**: toggle **Enable Phone Signups**. (Provider can stay Twilio;
     the Send SMS hook overrides delivery.)
   - Auth → Hooks → **Send SMS**: set it to the `send-sms-hook` Edge Function.
   - Copy the generated **hook secret** (`v1,whsec_…`) and set it on the function:
     ```bash
     supabase secrets set SEND_SMS_HOOK_SECRET='v1,whsec_...'
     ```
   - Set OTP length to **6** and expiry to **~5 min** (Auth → Providers → Phone).

4. **Verify:** in the app, choose *Phone*, enter an Ethiopian number, and confirm the SMS
   arrives and the code verifies. Function logs: `supabase functions logs send-sms-hook`.

> The hook receives `{ user: { phone }, sms: { otp } }`, verifies the Standard Webhooks
> signature with `SEND_SMS_HOOK_SECRET`, and sends the code via the configured gateway.

## 2. Email OTP (code, not magic link)

- Auth → Email Templates → **Magic Link**: ensure the body includes the **`{{ .Token }}`**
  variable (a 6-digit code), e.g. *"Your KirayLink code is `{{ .Token }}`"*. Without it,
  `verifyOtp({ type: 'email' })` (which the app uses) has no code to verify.
- Keep **Confirm email** on (`mailer_autoconfirm = false`).

## 3. Client — already done

- `src/providers/auth-provider.tsx`: `signInWithOtp` + `verifyOtp` for both `sms` and `email`.
- `src/app/(auth)/verify.tsx`: `textContentType="oneTimeCode"` + `autoComplete="sms-otp"` for
  iOS AutoFill / Android SMS autofill (§5.5).

## Delivery auditing

Every send writes one `notification_logs` row (channel `sms`, template `auth_otp`) on both success
(`status='sent'`) and failure (`status='failed'`, with `failure_reason`) — for cost tracking and
debugging (§4.6). The hook writes as `service_role` (bypasses RLS); the OTP body is **not** stored.

- Run `marketplace-app/db/2026-07-03-notification-logs-ensure.sql` once (idempotent) to guarantee
  the table exists on the shared project. `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are injected
  into Edge Functions automatically — no extra secrets needed.
- Cost/failure queries are at the bottom of that SQL file.

## Delivery retries

The hook retries a failing send inline before giving up. Because the Send SMS hook is synchronous
and GoTrue times it out (~5s), attempts are kept small and backoff short:

- `SMS_MAX_ATTEMPTS` (default `2`) — total attempts, i.e. one retry.
- `SMS_RETRY_BACKOFF_MS` (default `300`) — linear backoff (300ms, 600ms, …) between attempts.

Each attempt is logged; `notification_logs.retry_count` records the retries performed. When all
attempts fail, the row is written with `status='failed'` + `alert_sent=true` and a tagged
`[ALERT]` line is logged (wire it to email/Slack for a real Super Admin alert). The user can also
trigger a fresh send via the "Resend" button. Keep `SMS_MAX_ATTEMPTS` low so the hook stays within
GoTrue's timeout.

## Notes / hardening

- Rate limits: keep Supabase's per-hour OTP limits; the lead form has its own limit (A3/§6.2).
- Consider a dedicated alphanumeric sender ID ("KirayLink") once registered with the gateway.

## Tests

- `deno test supabase/functions/send-sms-hook/phone.test.ts` — MSISDN normalization unit tests.
