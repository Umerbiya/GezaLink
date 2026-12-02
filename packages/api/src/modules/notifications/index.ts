/**
 * `notifications` — public surface.
 *
 * Re-export only what other modules may call.
 */

// S3.3: the lister's notices for a moderation decision. S5.5 turns the code registry into the `notification_templates` table.
export {
  isNotificationKey,
  isNotificationLocale,
  LISTING_NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  renderNotification,
} from './templates';
export type { NotificationKey, NotificationLocale, NotificationVars, RenderedNotification } from './templates';
