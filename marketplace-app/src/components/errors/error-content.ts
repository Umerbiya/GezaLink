import {
  Construction,
  Lock,
  SearchX,
  ServerCrash,
  ShieldAlert,
  TimerOff,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from 'lucide-react-native';

import type { MessageKey } from '@/i18n/messages';
import type { AppErrorKind } from '@/lib/errors';

export type ErrorPrimaryAction = 'retry' | 'sign-in' | 'go-home' | 'go-back';

export interface ErrorContent {
  Icon: LucideIcon;
  titleKey: MessageKey;
  descriptionKey: MessageKey;
  /** Tinted-circle tone behind the icon — `danger` for hard failures the user can't
   * self-resolve, `brand` for transient/expected states (offline, timeout, 404). */
  tone: 'danger' | 'brand';
  primaryAction: ErrorPrimaryAction;
  primaryLabelKey: MessageKey;
}

/**
 * Single source of truth for how each `AppErrorKind` is presented — icon, copy,
 * tone, and default primary action. `ErrorView` (`error-view.tsx`) renders from
 * this; the root `ErrorBoundary` (`error-boundary.tsx`) reads the same table for
 * its plain-English (non-`t()`) fallback since it may render before `LocaleProvider`
 * mounts.
 */
export const ERROR_CONTENT: Record<AppErrorKind, ErrorContent> = {
  'no-internet': {
    Icon: WifiOff,
    titleKey: 'error.noInternet.title',
    descriptionKey: 'error.noInternet.description',
    tone: 'brand',
    primaryAction: 'retry',
    primaryLabelKey: 'error.retry',
  },
  'server-unavailable': {
    Icon: ServerCrash,
    titleKey: 'error.serverUnavailable.title',
    descriptionKey: 'error.serverUnavailable.description',
    tone: 'danger',
    primaryAction: 'retry',
    primaryLabelKey: 'error.retry',
  },
  timeout: {
    Icon: TimerOff,
    titleKey: 'error.timeout.title',
    descriptionKey: 'error.timeout.description',
    tone: 'brand',
    primaryAction: 'retry',
    primaryLabelKey: 'error.retry',
  },
  unauthorized: {
    Icon: Lock,
    titleKey: 'error.unauthorized.title',
    descriptionKey: 'error.unauthorized.description',
    tone: 'brand',
    primaryAction: 'sign-in',
    primaryLabelKey: 'error.signInAgain',
  },
  forbidden: {
    Icon: ShieldAlert,
    titleKey: 'error.forbidden.title',
    descriptionKey: 'error.forbidden.description',
    tone: 'danger',
    primaryAction: 'go-home',
    primaryLabelKey: 'error.goHome',
  },
  'not-found': {
    Icon: SearchX,
    titleKey: 'error.notFound.title',
    descriptionKey: 'error.notFound.description',
    tone: 'brand',
    primaryAction: 'go-home',
    primaryLabelKey: 'error.goHome',
  },
  maintenance: {
    Icon: Construction,
    titleKey: 'error.maintenance.title',
    descriptionKey: 'error.maintenance.description',
    tone: 'brand',
    primaryAction: 'retry',
    primaryLabelKey: 'error.retry',
  },
  unexpected: {
    Icon: TriangleAlert,
    titleKey: 'error.unexpected.title',
    descriptionKey: 'error.unexpected.description',
    tone: 'danger',
    primaryAction: 'retry',
    primaryLabelKey: 'error.retry',
  },
};

/** Plain-English fallback copy for the root ErrorBoundary, which may render
 * before `LocaleProvider` (and therefore `t()`) is available. Kept in sync with
 * the `en` block of `error.*` keys in `src/i18n/messages.ts` by convention —
 * only the root boundary's `unexpected` kind is actually reachable in practice
 * (render-time throws aren't network errors), but the full table is here so any
 * `AppError` thrown during render still renders on-brand. */
export const ERROR_FALLBACK_TEXT: Record<AppErrorKind, { title: string; description: string }> = {
  'no-internet': {
    title: "You're offline",
    description: 'Check your Wi-Fi or mobile data connection and try again.',
  },
  'server-unavailable': {
    title: "Can't reach Gezalink",
    description: 'Our servers are having trouble right now. Please try again in a moment.',
  },
  timeout: {
    title: 'This is taking too long',
    description: 'The request timed out. Check your connection and try again.',
  },
  unauthorized: {
    title: 'Your session has expired',
    description: 'Please sign in again to continue.',
  },
  forbidden: {
    title: "You don't have access",
    description: "You don't have permission to view this.",
  },
  'not-found': {
    title: 'Not found',
    description: "This page or listing doesn't exist or may have been removed.",
  },
  maintenance: {
    title: 'Gezalink is under maintenance',
    description: "We're making some improvements. Please check back shortly — this won't take long.",
  },
  unexpected: {
    title: 'Something went wrong',
    description: 'An unexpected error occurred. Please try again.',
  },
};
