/** Auth and account-security emails. Each builds subject + html + text; sending is `index.ts`. */
import { BRAND, render, type Content } from './layout';
import type { EmailMessage } from './send';

export type Built = Pick<EmailMessage, 'subject' | 'text' | 'html' | 'sender' | 'category'>;

const build = (subject: string, category: string, c: Content, sender: 'auth' | 'default' = 'auth'): Built => {
  const { html, text } = render(c);
  return { subject, html, text, sender, category };
};

const IGNORE = "If you didn't request this, you can ignore this email. No action is needed.";

export const templates = {
  otp(code: string, purpose: 'sign-in' | 'verify' | 'reset' = 'sign-in'): Built {
    const intro =
      purpose === 'reset' ? 'Use this code to reset your password.'
      : purpose === 'verify' ? 'Use this code to verify your email address.'
      : 'Use this code to continue signing in.';
    return build(
      purpose === 'reset' ? `${BRAND} password reset code: ${code}` : `${BRAND} verification code: ${code}`,
      `auth.otp.${purpose}`,
      { preheader: `Your code is ${code}`, heading: 'Your verification code', paragraphs: [intro], code,
        footnote: `The code expires in 10 minutes and works once. ${IGNORE} Never share this code with anyone.` },
    );
  },
  passwordReset(url: string): Built {
    return build(`Reset your ${BRAND} password`, 'auth.password_reset', {
      heading: 'Reset your password', paragraphs: ['We received a request to reset your password. Choose a new one with the button below.'],
      cta: { label: 'Choose a new password', url },
      footnote: `The link expires in 1 hour and can be used once. If you didn't request a reset, your password is unchanged.` });
  },
  verifyEmail(url: string): Built {
    return build(`Confirm your ${BRAND} email address`, 'auth.verify_email', {
      heading: 'Confirm your email address', paragraphs: ['Confirm this email address to finish setting up your account.'],
      cta: { label: 'Confirm email address', url }, footnote: `The link expires in 1 hour and can be used once. ${IGNORE}` });
  },
  welcome(name: string | null | undefined, appUrl: string): Built {
    const who = name?.trim() ? `, ${name.trim().split(/\s+/)[0]}` : '';
    return build(`Welcome to ${BRAND}`, 'auth.welcome', {
      preheader: 'Your account is ready', heading: `Welcome to ${BRAND}${who}`,
      paragraphs: ['Your account is ready. Browse homes for rent and sale, save the ones you like, and message listers directly.'],
      cta: { label: `Open ${BRAND}`, url: appUrl } }, 'default');
  },
  passwordChanged(whenIso: string, resetUrl: string): Built {
    return build(`Your ${BRAND} password was changed`, 'auth.password_changed', {
      heading: 'Your password was changed', paragraphs: [`The password on your account was changed on ${whenIso}.`,
        "If this was you, nothing more to do. If it was not, reset your password now and contact support."],
      cta: { label: 'Reset my password', url: resetUrl } });
  },
  emailChangeConfirm(newEmail: string, url: string): Built {
    return build(`Approve changing your ${BRAND} email`, 'auth.email_change_confirm', {
      heading: 'Approve your email change', paragraphs: [`Someone asked to change the email on your account to ${newEmail}. Approve it only if it was you.`],
      cta: { label: 'Approve the change', url }, footnote: `The link expires in 1 hour and can be used once. If it was not you, ignore this email and consider changing your password.` });
  },
  /** R2.5: to the address an account has just left, once the new one is verified. The new address is shown masked: this mail may be read by someone else. */
  emailChanged(newEmail: string, resetUrl: string): Built {
    const [local = '', domain = ''] = newEmail.split('@');
    const masked = `${local.slice(0, 1)}***@${domain}`;
    return build(`The email on your ${BRAND} account was changed`, 'auth.email_changed', {
      heading: 'Your account email was changed', paragraphs: [`The email on your account is now ${masked}. Sign-in links and notices will go there from now on, not to this address.`,
        'If this was you, nothing more to do. If it was not, reset your password now and contact support.'],
      cta: { label: 'Reset my password', url: resetUrl } });
  },
  invite(url: string, opts?: { fullName?: string | null; invitedByRole?: string | null }): Built {
    const who = opts?.fullName?.trim() ? `${opts.fullName.trim()}, an` : 'An';
    const by = opts?.invitedByRole ? ` by a ${opts.invitedByRole.replace(/_/g, ' ')}` : '';
    return build(`You've been invited to ${BRAND}`, 'auth.invite', {
      heading: `You've been invited to ${BRAND}`, paragraphs: [`${who} account was created for you${by}. Set your password to activate it.`],
      cta: { label: 'Set your password', url },
      footnote: `The link expires in 7 days. If you weren't expecting this, ignore the email and the account stays unusable.` });
  },
  /** A domain notification (listing approved, order confirmed, ...), already rendered in the person's language. */
  notice(title: string, body: string, link?: string | null, ctaLabel = 'Open'): Built {
    return build(title, 'notice', { preheader: body.slice(0, 90), heading: title, paragraphs: body.split(/\n{2,}/),
      ...(link ? { cta: { label: ctaLabel, url: link } } : {}) }, 'default');
  },
};
