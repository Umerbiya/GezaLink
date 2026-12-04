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
  NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  ORDER_DEEP_LINK,
  ORDER_NOTIFICATION_KEYS,
  renderNotification,
  VERIFICATION_DEEP_LINK,
  VERIFICATION_NOTIFICATION_KEYS,
  VIEWING_DEEP_LINK,
  VIEWING_NOTIFICATION_KEYS,
} from './templates';
export type { NotificationKey, NotificationLocale, NotificationVars, RenderedNotification } from './templates';
