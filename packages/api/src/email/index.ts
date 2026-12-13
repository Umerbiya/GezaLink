/**
 * Outbound email: the one module every email goes through. Public surface:
 *   - `sendEmail` (throws) / `sendEmailSafe` (logs, never throws)
 *   - the auth senders below (names unchanged since the Supabase days)
 *   - `portalOrigin` (the app base URL for links)
 * Provider is chosen by env (`smtp` | `resend` | `http` | `log`); see `./config.ts` and `.env.example`.
 * No `'use server'`, no `next/*`: importable from the portal, `apps/api` and the scheduler.
 */
import { portalOrigin } from './config';
import { sendEmail, sendEmailSafe } from './send';
import { templates } from './templates';

export { portalOrigin, supportAddress } from './config';
export { sendEmail, sendEmailSafe, redact, type EmailMessage, type EmailResult } from './send';
export { templates } from './templates';

const go = (to: string, b: ReturnType<(typeof templates)['otp']>) => sendEmail({ to, ...b }).then(() => undefined);

export const sendAuthOtpEmail = (email: string, code: string, purpose: 'sign-in' | 'verify' | 'reset' = 'sign-in') =>
  go(email, templates.otp(code, purpose));
export const sendPasswordResetEmail = (email: string, url: string) => go(email, templates.passwordReset(url));
export const sendVerifyEmailLink = (email: string, url: string) => go(email, templates.verifyEmail(url));
export const sendInviteEmail = (email: string, url: string, opts?: { fullName?: string | null; invitedByRole?: string | null }) =>
  go(email, templates.invite(url, opts));
export const sendEmailChangeConfirmation = (currentEmail: string, newEmail: string, url: string) =>
  go(currentEmail, templates.emailChangeConfirm(newEmail, url));

// Side-effect mails: never throw.
export const sendEmailChangedNotice = (oldEmail: string, newEmail: string) =>
  sendEmailSafe({ to: oldEmail, ...templates.emailChanged(newEmail, `${portalOrigin()}/auth/forgot-password`) });
export const sendWelcomeEmail = (email: string, name?: string | null) =>
  sendEmailSafe({ to: email, ...templates.welcome(name, portalOrigin()) });
export const sendPasswordChangedEmail = (email: string) =>
  sendEmailSafe({ to: email, ...templates.passwordChanged(new Date().toUTCString(), `${portalOrigin()}/auth/forgot-password`) });
