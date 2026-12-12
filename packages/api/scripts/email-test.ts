/**
 * Render or send every email template.
 *   pnpm --filter @Gezalink/api email:test                       # list templates + config status
 *   pnpm --filter @Gezalink/api email:test -- --render           # write HTML previews to ./email-previews/
 *   pnpm --filter @Gezalink/api email:test -- --to you@domain    # send all templates to one inbox
 *   pnpm --filter @Gezalink/api email:test -- --to you@domain --only otp
 */
import { mkdirSync, writeFileSync } from 'node:fs';

import { emailEnabled, fromAddress, resolveProvider, smtpSettings } from '../src/email/config';
import { sendEmail } from '../src/email/send';
import { templates } from '../src/email/templates';

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? null : (process.argv[i + 1] ?? 'true'); };
const base = 'https://example.invalid';
const all = {
  otp: templates.otp('123456', 'sign-in'),
  password_reset: templates.passwordReset(`${base}/reset?token=TEST`),
  verify_email: templates.verifyEmail(`${base}/verify?token=TEST`),
  welcome: templates.welcome('Test User', base),
  password_changed: templates.passwordChanged(new Date().toUTCString(), `${base}/forgot`),
  email_change_confirm: templates.emailChangeConfirm('new@example.invalid', `${base}/confirm?token=TEST`),
  invite: templates.invite(`${base}/invite?token=TEST`, { fullName: 'Test User', invitedByRole: 'admin' }),
  notice: templates.notice('Your listing was approved', 'Your listing is now live.\n\nTenants can find it in search.', `${base}/listings/1`, 'View listing'),
} as const;

async function main() {
  const only = arg('only');
  const picked = Object.entries(all).filter(([k]) => !only || k === only);
  console.log(`provider=${resolveProvider()} enabled=${emailEnabled()} from=${fromAddress() ?? '(unset)'} smtp=${smtpSettings() ? 'configured' : 'not configured'}`);
  if (arg('render')) {
    mkdirSync('email-previews', { recursive: true });
    for (const [k, t] of picked) writeFileSync(`email-previews/${k}.html`, t.html ?? '');
    console.log(`wrote ${picked.length} previews to ./email-previews/`);
  }
  const to = arg('to');
  if (to) {
    for (const [k, t] of picked) {
      const r = await sendEmail({ to, ...t, subject: `[test] ${t.subject}` });
      console.log(`${k}: ${r.delivered ? 'sent' : 'NOT delivered (preview only)'} ${r.messageId}`);
    }
  } else if (!arg('render')) console.log('templates:', Object.keys(all).join(', '));
}
main().catch((e) => { console.error('email test failed:', e instanceof Error ? e.message : e); process.exit(1); });
