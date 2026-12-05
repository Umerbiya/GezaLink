/**
 * The deep-link vocabulary of the notification catalog, as a fixture for the Expo app (S6.4). The app cannot import this package, so
 * `core-sdk/src/__fixtures__/notification-links.json` carries each key's route pattern and the app's test resolves every one.
 */
import { NOTIFICATION_KEYS, describeNotification, type NotificationKey } from './templates';

export interface NotificationLinkRow {
  key: NotificationKey;
  /** The app route, `{{entity_id}}` being the only slot. */
  link: string;
  /** The portal path under the locale prefix. */
  web: string;
}

export function notificationLinksFixture(): NotificationLinkRow[] {
  return NOTIFICATION_KEYS.map((key) => {
    const { link, web } = describeNotification(key);
    return { key, link, web };
  });
}
