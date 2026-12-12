// Plain server module (NOT 'use server'): the outbound sender. A Server Action is callable from any
// browser, and `sendNotification` takes a recipient and a key with no caller check, so it must never be
// one (Oct-19 plan P6.2, audit D2). `root-actions-permissions.test` scans for the directive coming back.
// The session-scoped reads and the admin log viewer stay in ./notifications.
//
// v2 S5.5: this file used to hold the v1 template registry and three dispatchers (`dispatchNotification`,
// `dispatchMultiChannel`, `notifyInApp`) for the brokerage workflow. They are gone. Every notice now goes through
// `notifications.send(key, recipient, vars)` (`modules/notifications/send.ts`); this file only binds it to the real
// database client, the Expo push and the email provider, for the callers that run outside a request (the job
// drain in `apps/api`, the crons).
import { prisma } from '@Gezalink/database';

import { portalOrigin, sendEmail, templates } from './email';
import { send, type SendDeps, type SendOptions, type SendResult } from './modules/notifications/send';
import type { NotificationKey, NotificationVars } from './modules/notifications/templates';
import { sendExpoPush } from './push';

export const defaultSendDeps: SendDeps = {
  db: prisma,
  push: (profileIds, message) => sendExpoPush(profileIds, message),
  // Branded HTML for the domain notices; the plain-text part stays the fallback.
  email: (m) =>
    sendEmail({
      to: m.to,
      ...(m.body !== undefined ? templates.notice(m.subject, m.body, m.link) : { subject: m.subject, text: m.text }),
    }),
  origin: portalOrigin,
};

/**
 * `notifications.send(key, recipient, vars)`: validate, check the person's preferences, render in their language and deliver on every channel
 * the key uses. Throws when a channel failed (after trying the others), so a job that calls it is retried.
 */
export function sendNotification<K extends NotificationKey>(
  key: K,
  recipientId: string,
  vars: NotificationVars<K>,
  opts?: SendOptions,
  deps: SendDeps = defaultSendDeps,
): Promise<SendResult> {
  return send(deps, key, recipientId, vars, opts);
}
