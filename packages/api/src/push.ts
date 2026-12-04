// ============================================================================
// EXPO PUSH DELIVERY
// Reads Expo push tokens registered by the mobile app (device_push_tokens,
// populated via the register_push_token RPC) and sends notifications through
// Expo's push service. Every in-app notification that targets a mobile user
// (tenant / direct owner / local broker) is mirrored here so it arrives as a
// banner even when the app is closed.
//
// Best-effort by contract: this never throws. Delivery is not guaranteed — the
// in_app_notifications row is the source of truth; push is a courtesy layer.
// ============================================================================
import { prisma } from '@Gezalink/database';

const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';

/** Expo push tokens look like `ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]`. */
function isExpoToken(token: string): boolean {
  return /^ExponentPushToken\[.+\]$/.test(token) || /^ExpoPushToken\[.+\]$/.test(token);
}

type PushMessage = {
  title: string;
  body: string;
  /** Arbitrary payload delivered to the app; `deepLink` drives tap navigation. */
  data?: Record<string, unknown>;
};

/**
 * Send an Expo push to every device registered for the given profile(s).
 * Silently no-ops when there are no tokens or the request fails.
 *
 * A transport only: whether this person wants this notice is decided by `notifications.send` (`_notification_allowed`) before it gets here.
 */
export async function sendExpoPush(profileIds: string[], message: PushMessage): Promise<void> {
  try {
    const ids = Array.from(new Set(profileIds.filter(Boolean)));
    if (ids.length === 0) return;

    const rows = await prisma.devicePushToken.findMany({
      where: { profile_id: { in: ids } },
      select: { expo_token: true },
    });

    const tokens = rows.map((r) => r.expo_token).filter(isExpoToken);
    if (tokens.length === 0) return;

    // Expo accepts up to 100 messages per request.
    const chunks: string[][] = [];
    for (let i = 0; i < tokens.length; i += 100) chunks.push(tokens.slice(i, i + 100));

    for (const chunk of chunks) {
      const payload = chunk.map((to) => ({
        to,
        title: message.title,
        body: message.body,
        sound: 'default' as const,
        data: message.data ?? {},
        channelId: 'default',
      }));

      const res = await fetch(EXPO_PUSH_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        console.error(`[push] Expo send failed ${res.status}: ${await res.text().catch(() => '')}`);
        continue;
      }

      // Prune tokens Expo reports as permanently invalid so they stop wasting
      // sends. Transient errors (MessageRateExceeded) are left alone.
      const json = (await res.json().catch(() => null)) as
        | { data?: Array<{ status?: string; details?: { error?: string } }> }
        | null;
      const dead: string[] = [];
      json?.data?.forEach((ticket, i) => {
        if (ticket?.status === 'error' && ticket?.details?.error === 'DeviceNotRegistered') {
          dead.push(chunk[i]);
        }
      });
      if (dead.length > 0) {
        await prisma.devicePushToken
          .deleteMany({ where: { expo_token: { in: dead } } })
          .catch(() => {});
      }
    }
  } catch (e) {
    console.error('[push] sendExpoPush error', e);
  }
}
