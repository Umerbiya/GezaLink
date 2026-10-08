/**
 * Outbound transactional email.
 *
 * **This is new code, and it exists because Phase 2 removes the thing that used
 * to do this job.** Supabase Auth (GoTrue) sent every auth email we rely on —
 * the staff 2FA code, the marketplace email OTP, password reset, and the admin
 * invite link — from its own SMTP configuration. Nothing in this repository has
 * ever sent an email. The migration plan's §2.7 says "our own invite email via
 * `notifications.ts`", but `notifications.ts` has no email channel either: its
 * `DispatchPayload` covers sms / push / telegram / whatsapp / in-app only.
 *
 * Same contract and shape as `./sms`, deliberately:
 *   - no `'use server'`, no `next/*` import — importable from the portal, the
 *     Fastify API (Phase 3) and the scheduler (Phase 9) alike;
 *   - HTTP providers only, no SMTP client, so it needs no native dependency and
 *     stays runnable on any runtime that has `fetch`;
 *   - missing credentials are **fatal in production** and a logged no-op in
 *     dev, so local work isn't blocked behind a mail provider but a
 *     misconfigured deploy fails loudly instead of silently dropping the 2FA
 *     code that is the portal's second factor.
 *
 * Env contract:
 *   EMAIL_PROVIDER = resend (default) | http
 *   EMAIL_FROM             — required in production, e.g. "Gezalink <no-reply@gezalink.com>"
 *   RESEND_API_KEY         — provider=resend
 *   EMAIL_GATEWAY_URL      — provider=http; POSTed { to, from, subject, html, text }
 *   EMAIL_GATEWAY_TOKEN    — provider=http, optional bearer token
 */

/**
 * Absolute origin for links we put in emails (invites, resets).
 *
 * Needed because these links are built server-side, outside any request, so
 * there is no `window.location` and no incoming `Host` header to lean on. Named
 * separately from Better Auth's `baseURL` because they can legitimately differ
 * once the Fastify service exists: the API's own origin is not where a human
 * clicks a link.
 *
 * Fails loudly in production rather than emitting a `http://localhost:3000`
 * invite link to a real broker.
 */
export function portalOrigin(): string {
  const origin =
    process.env.PORTAL_ORIGIN ??
    process.env.NEXT_PUBLIC_PORTAL_ORIGIN ??
    process.env.BETTER_AUTH_URL;
  if (origin) return origin.replace(/\/$/, '');
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[email] PORTAL_ORIGIN must be set in production: it is the origin used in invite and ' +
        'password-reset links, and a wrong value sends users somewhere they cannot sign in.',
    );
  }
  return 'http://localhost:3000';
}

export type EmailMessage = {
  to: string;
  subject: string;
  /** Plain-text body. Always set — it is the fallback and the dev-log preview. */
  text: string;
  /** Optional HTML body. When absent the provider gets `text` only. */
  html?: string;
};

function emailUnconfigured(provider: string, msg: EmailMessage): { messageId: string } {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Email provider '${provider}' is not configured (missing credentials or EMAIL_FROM)`);
  }
  // The dev preview deliberately includes the body: a 6-digit OTP that is only
  // ever logged is exactly what a developer needs to finish a login locally.
  console.warn(`[email:dev-noop] provider=${provider} → ${msg.to}\n  subject: ${msg.subject}\n  ${msg.text}`);
  return { messageId: `EMAIL-DEV-${Date.now()}` };
}

function fromAddress(): string | null {
  return process.env.EMAIL_FROM?.trim() || null;
}

async function emailViaResend(msg: EmailMessage): Promise<{ messageId: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = fromAddress();
  if (!apiKey || !from) return emailUnconfigured('resend', msg);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [msg.to],
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
    }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`Resend ${res.status}: ${raw}`);
  let id = `RS-${Date.now()}`;
  try {
    id = JSON.parse(raw)?.id ?? id;
  } catch { /* keep fallback id */ }
  return { messageId: id };
}

async function emailViaHttpGateway(msg: EmailMessage): Promise<{ messageId: string }> {
  const url = process.env.EMAIL_GATEWAY_URL;
  const token = process.env.EMAIL_GATEWAY_TOKEN;
  const from = fromAddress();
  if (!url || !from) return emailUnconfigured('http', msg);

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ to: msg.to, from, subject: msg.subject, text: msg.text, html: msg.html }),
  });
  if (!res.ok) throw new Error(`Email gateway ${res.status}: ${await res.text()}`);
  return { messageId: `HTTP-${Date.now()}` };
}

/** Throws on a hard provider failure, so the caller can report "we couldn't send it". */
export async function sendEmail(msg: EmailMessage): Promise<{ messageId: string }> {
  const provider = process.env.EMAIL_PROVIDER ?? 'resend';
  if (provider === 'http') return emailViaHttpGateway(msg);
  return emailViaResend(msg);
}

// ---------------------------------------------------------------------------
// Auth templates — the four emails GoTrue used to own.
//
// Plain text first, HTML as a courtesy. Kept here rather than in
// `notifications.ts`'s template registry because that registry is for domain
// notifications (a showing, a requirement, a payout) written by product, while these
// four are mechanical parts of the auth flow and must not be editable into a
// state where the code is missing from the body.
// ---------------------------------------------------------------------------

const BRAND = 'Gezalink';

const wrap = (heading: string, body: string): string =>
  `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#18181b">` +
  `<h2 style="margin:0 0 12px;font-size:18px">${heading}</h2>${body}` +
  `<p style="margin-top:24px;font-size:12px;color:#71717a">${BRAND}</p></div>`;

const codeBlock = (code: string): string =>
  `<p style="font-size:30px;font-weight:700;letter-spacing:.22em;margin:16px 0">${code}</p>`;

/**
 * Staff portal 2FA and marketplace email-OTP code.
 *
 * `purpose` only changes the wording. It must never change whether the code is
 * present: the portal's second factor is this email.
 */
export async function sendAuthOtpEmail(
  email: string,
  code: string,
  purpose: 'sign-in' | 'verify' | 'reset' = 'sign-in',
): Promise<void> {
  const subject =
    purpose === 'reset'
      ? `${BRAND} password reset code: ${code}`
      : `${BRAND} verification code: ${code}`;
  // The 'sign-in' wording has to read correctly in two places, because the
  // marketplace's password-reset flow sends a `sign-in` OTP deliberately (see
  // `startPasswordReset` in public/auth.ts — the plugin namespaces codes by type
  // and only the 'sign-in' key is verifiable by the endpoint that establishes the
  // session). "Continue signing in" is true whether the user is logging in or
  // signing in in order to choose a new password.
  const intro =
    purpose === 'reset'
      ? 'Use this code to reset your password.'
      : purpose === 'verify'
        ? 'Use this code to verify your email address.'
        : 'Use this code to continue signing in.';

  await sendEmail({
    to: email,
    subject,
    text: `${intro}\n\n${code}\n\nThe code expires in 10 minutes. If you didn't request it, ignore this email — no action is needed.`,
    html: wrap(
      intro,
      codeBlock(code) +
        `<p style="color:#52525b">The code expires in 10 minutes. If you didn't request it, ignore this email — no action is needed.</p>`,
    ),
  });
}

/** Password reset link (the portal's forgot-password flow). */
export async function sendPasswordResetEmail(email: string, url: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `Reset your ${BRAND} password`,
    text: `Open this link to choose a new password:\n\n${url}\n\nThe link expires in 1 hour. If you didn't request a reset, ignore this email — your password is unchanged.`,
    html: wrap(
      'Reset your password',
      `<p><a href="${url}" style="color:#0f766e">Choose a new password</a></p>` +
        `<p style="color:#52525b">The link expires in 1 hour. If you didn't request a reset, ignore this email — your password is unchanged.</p>`,
    ),
  });
}

/**
 * Admin-created account invite — the replacement for
 * `supabase.auth.admin.inviteUserByEmail`. The invited user has no credential
 * yet; the link is a one-time password-reset token, so following it is what sets
 * their first password.
 */
export async function sendInviteEmail(
  email: string,
  url: string,
  opts?: { fullName?: string | null; invitedByRole?: string | null },
): Promise<void> {
  const who = opts?.fullName?.trim() ? `${opts.fullName.trim()}, ` : '';
  const by = opts?.invitedByRole ? ` by a ${opts.invitedByRole.replace(/_/g, ' ')}` : '';
  await sendEmail({
    to: email,
    subject: `You've been invited to ${BRAND}`,
    text:
      `${who}an account was created for you on ${BRAND}${by}.\n\n` +
      `Set your password to activate it:\n\n${url}\n\n` +
      `The link expires in 7 days. If you weren't expecting this, ignore the email and the account stays unusable.`,
    html: wrap(
      `You've been invited to ${BRAND}`,
      `<p>${who ? who.replace(/, $/, ', ') : ''}an account was created for you${by}.</p>` +
        `<p><a href="${url}" style="color:#0f766e">Set your password</a></p>` +
        `<p style="color:#52525b">The link expires in 7 days. If you weren't expecting this, ignore the email and the account stays unusable.</p>`,
    ),
  });
}

/** Email-address change / signup verification link. */
export async function sendVerifyEmailLink(email: string, url: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `Confirm your ${BRAND} email address`,
    text: `Confirm this email address:\n\n${url}\n\nThe link expires in 1 hour.`,
    html: wrap(
      'Confirm your email address',
      `<p><a href="${url}" style="color:#0f766e">Confirm email address</a></p>` +
        `<p style="color:#52525b">The link expires in 1 hour.</p>`,
    ),
  });
}
