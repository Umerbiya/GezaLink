import Constants from 'expo-constants';
import type * as SentryNS from '@sentry/react-native';
import type { PostHog as PostHogClient } from 'posthog-react-native';

/**
 * Observability seam (F1 crash reporting + F2 analytics).
 *
 * `captureError` forwards to Sentry, `trackEvent` forwards to PostHog — both are
 * lazily loaded and silently no-op if their env var (DSN / API key) is unset, so
 * the app works identically in local dev before real keys are provisioned. Sentry's
 * native module isn't present in Expo Go, so it's additionally skipped there; the
 * `require()` + try/catch keeps this file safe to import from any environment.
 */

export type AnalyticsEvent =
  | { name: 'listing_viewed'; listingId: string }
  | { name: 'contact_agent_submitted'; listingId: string; channel?: 'call' | 'whatsapp' | 'telegram' | 'schedule' }
  | { name: 'showing_requested' }
  | { name: 'search_saved' }
  | { name: 'sign_in_started'; method: 'password' | 'google' }
  | { name: 'sign_up_started' }
  | { name: 'password_reset_requested' }
  | { name: 'favorite_toggled'; added: boolean }
  // Phase 4 — the customer asked the team to go and FIND a property, as opposed to
  // `search_saved`, which is the passive notify-me counterpart.
  | { name: 'find_me_requested' };

const IS_EXPO_GO = Constants.executionEnvironment === 'storeClient';
const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;
const POSTHOG_API_KEY = process.env.EXPO_PUBLIC_POSTHOG_API_KEY;
const POSTHOG_HOST = process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';

let sentryModule: typeof SentryNS | null | undefined;
function loadSentry(): typeof SentryNS | null {
  if (!SENTRY_DSN || IS_EXPO_GO) return null;
  if (sentryModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      sentryModule = require('@sentry/react-native') as typeof SentryNS;
      sentryModule.init({ dsn: SENTRY_DSN, tracesSampleRate: __DEV__ ? 1.0 : 0.2 });
    } catch {
      sentryModule = null;
    }
  }
  return sentryModule ?? null;
}

let posthogClient: PostHogClient | null | undefined;
function loadPostHog(): PostHogClient | null {
  if (!POSTHOG_API_KEY) return null;
  if (posthogClient === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { PostHog } = require('posthog-react-native') as typeof import('posthog-react-native');
      posthogClient = new PostHog(POSTHOG_API_KEY, { host: POSTHOG_HOST });
    } catch {
      posthogClient = null;
    }
  }
  return posthogClient ?? null;
}

export function trackEvent(event: AnalyticsEvent): void {
  if (__DEV__) {
    console.log('[analytics]', event.name, event);
  }
  try {
    const { name, ...properties } = event;
    loadPostHog()?.capture(name, properties);
  } catch {
    // never let telemetry break the calling flow
  }
}

export function captureError(error: unknown, context?: Record<string, unknown>): void {
  if (__DEV__) {
    console.warn('[error]', error, context ?? '');
  }
  try {
    loadSentry()?.captureException(error, context ? { extra: context } : undefined);
  } catch {
    // never let telemetry break the calling flow
  }
}
