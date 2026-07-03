/**
 * Observability seam (F1 crash reporting + F2 analytics).
 *
 * Deliberately provider-agnostic: `captureError` and `trackEvent` currently log in
 * dev and no-op in production. Wire a real sink here (Sentry for errors, PostHog /
 * Amplitude / Firebase for events) — a dev build is required for native crash
 * reporting, so this indirection keeps the app Expo Go-compatible today.
 */

export type AnalyticsEvent =
  | { name: 'listing_viewed'; listingId: string }
  | { name: 'contact_agent_submitted'; listingId: string }
  | { name: 'showing_requested' }
  | { name: 'search_saved' }
  | { name: 'sign_in_started'; channel: 'sms' | 'email' }
  | { name: 'favorite_toggled'; added: boolean };

export function trackEvent(event: AnalyticsEvent): void {
  if (__DEV__) {
    console.log('[analytics]', event.name, event);
  }
  // TODO(F2): forward to the analytics provider, e.g. posthog.capture(event.name, event).
}

export function captureError(error: unknown, context?: Record<string, unknown>): void {
  if (__DEV__) {
    console.warn('[error]', error, context ?? '');
  }
  // TODO(F1): forward to Sentry, e.g. Sentry.captureException(error, { extra: context }).
}
