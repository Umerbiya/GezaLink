/**
 * `notifications` — public surface.
 *
 * Re-export only what other modules may call.
 *
 * S5.5: `send` is `notifications.send(key, recipient, vars)`; the callers outside a request use the bound `sendNotification` in
 * `../../notify-core.ts`. The preference centre is `getMyNotificationPreferences` / `setMyNotificationPreference` / `setMyNotificationLocale`.
 */

export {
  BOOST_NOTIFICATION_KEYS,
  channelsAreValid,
  describeNotification,
  fillTemplate,
  isNotificationKey,
  isNotificationLocale,
  LISTING_NOTIFICATION_KEYS,
  MESSAGE_NOTIFICATION_KEYS,
  NOTIFICATION_KEYS,
  NOTIFICATION_LOCALES,
  notificationCategory,
  notificationChannels,
  notificationSchema,
  notificationVariables,
  OFFER_NOTIFICATION_KEYS,
  ORDER_DEEP_LINK,
  ORDER_NOTIFICATION_KEYS,
  renderNotification,
  renderTemplate,
  SAVED_SEARCH_NOTIFICATION_KEYS,
  seedRows,
  SUBSCRIPTION_NOTIFICATION_KEYS,
  VERIFICATION_DEEP_LINK,
  VERIFICATION_NOTIFICATION_KEYS,
  VIEWING_DEEP_LINK,
  VIEWING_EVENT_NOTIFICATION_KEYS,
  VIEWING_NOTIFICATION_KEYS,
} from './templates';
export type {
  NotificationChannel,
  NotificationDescription,
  NotificationKey,
  NotificationLocale,
  NotificationVars,
  RenderedNotification,
  RenderedTemplate,
  SeedRow,
} from './templates';

export { isDeliverableEmail, send } from './send';
export type { ChannelOutcome, PushMessage, SendDb, SendDeps, SendOptions, SendResult } from './send';

export { getMyNotificationPreferences, setMyNotificationLocale, setMyNotificationPreference } from './service';
export type { NotificationPreferences, SetPreferenceInput } from './service';

export {
  checkTemplateWording,
  getNotificationTemplate,
  listNotificationTemplates,
  previewNotificationTemplate,
  resetNotificationTemplate,
  sampleVariables,
  saveNotificationTemplate,
  TEMPLATE_BODY_MAX,
  TEMPLATE_TITLE_MAX,
} from './templates-admin';
export type {
  NotificationTemplateRow,
  PreviewInput,
  SaveTemplateInput,
  TemplateAddress,
  TemplateFilter,
  TemplatePreview,
  TemplateProblem,
  TemplateProblemCode,
} from './templates-admin';
