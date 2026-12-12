/** The single entry point for sending: `sendEmail` (throws) and `sendEmailSafe` (never throws). */
import {
  devPreviewEnabled, devRecipientOverride, emailEnabled, fromAddress, isProduction, replyToAddress,
  resolveProvider, type SenderKind,
} from './config';
import { deliver, providerReady } from './transports';

export type EmailMessage = {
  to: string;
  subject: string;
  /** Plain-text body. Always set: it is the fallback and the dev preview. */
  text: string;
  html?: string;
  /** Which sender address to use. Default `default`. */
  sender?: SenderKind;
  replyTo?: string | null;
  /** Short label for logs, e.g. `auth.password_reset`. Never put secrets in it. */
  category?: string;
};

export type EmailResult = { messageId: string; delivered: boolean };

/** Strip links and long digit runs so a log line can never carry a token or a code. */
export function redact(s: string): string {
  return s.replace(/https?:\/\/\S+/g, '[url]').replace(/\b\d{6,}\b/g, '[code]');
}

const maskTo = (to: string): string => to.replace(/^(.).*(@.*)$/, '$1***$2');

export async function sendEmail(msg: EmailMessage): Promise<EmailResult> {
  const label = msg.category ?? 'email';
  if (!emailEnabled()) {
    console.info(`[email] disabled (EMAIL_ENABLED=false): skipped ${label} -> ${maskTo(msg.to)}`);
    return { messageId: `EMAIL-DISABLED-${Date.now()}`, delivered: false };
  }

  const provider = resolveProvider();
  const from = fromAddress(msg.sender);
  if (provider === 'log' || !from || !providerReady(provider)) {
    if (isProduction()) {
      throw new Error(`Email is not configured (provider=${provider}; check EMAIL_FROM and the provider's credentials)`);
    }
    if (devPreviewEnabled()) {
      // Dev only, on purpose: a sign-in code or link that is only ever logged is what a developer needs locally.
      console.warn(`[email:dev-preview] ${label} -> ${msg.to}\n  subject: ${msg.subject}\n  ${msg.text.replace(/\n/g, '\n  ')}`);
    }
    return { messageId: `EMAIL-DEV-${Date.now()}`, delivered: false };
  }

  const override = devRecipientOverride();
  const to = override ?? msg.to;
  const subject = override ? `[to ${msg.to}] ${msg.subject}` : msg.subject;
  const id = await deliver(provider as 'smtp' | 'resend' | 'http', {
    from, to, subject, text: msg.text, html: msg.html, replyTo: msg.replyTo ?? replyToAddress(),
  });
  return { messageId: id, delivered: true };
}

/**
 * For side-effect mails (welcome, alerts, notices): a failure is logged without the body, link or code and
 * never propagates, so it cannot break the operation that triggered it.
 */
export async function sendEmailSafe(msg: EmailMessage): Promise<EmailResult | null> {
  try {
    return await sendEmail(msg);
  } catch (e) {
    console.error(`[email] ${msg.category ?? 'email'} -> ${maskTo(msg.to)} failed: ${redact(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
}
