import 'server-only';
import * as Sentry from '@sentry/nextjs';

// ============================================================================
// OBSERVABILITY (§6.3)
// ============================================================================
//
// Thin wrapper over Sentry so the server-action + cron layer (shared by portal
// and public-web) reports errors and operational alerts uniformly. `capture*`
// is a safe no-op when Sentry isn't initialized (no DSN in dev), so these never
// require a guard at the call site and never throw into a server action.
//
// PII defense-in-depth: Ethiopian phone numbers are scrubbed from the message
// and every string field in `context` before they reach Sentry, mirroring the
// `beforeSend` redaction in the app-level Sentry configs (which only cover
// exception values / request bodies, not the `extra` we attach here).
// ============================================================================

type ContextValue = string | number | boolean | null | undefined;
export interface ReportContext {
  /** Coarse subsystem tag, e.g. 'payouts', 'notifications', 'media-reconcile'. */
  area: string;
  /** Specific operation, e.g. 'settlePayout', 'processNotificationRetries'. */
  action: string;
  [key: string]: ContextValue;
}

const PHONE_RE = /(\+251[0-9]{9}|\b[79][0-9]{8}\b)/g;

function scrub<T extends ContextValue>(value: T): T {
  return (typeof value === 'string' ? value.replace(PHONE_RE, '[REDACTED_PHONE]') : value) as T;
}

function scrubContext({ area, action, ...rest }: ReportContext) {
  const extra: Record<string, ContextValue> = {};
  for (const [k, v] of Object.entries(rest)) extra[k] = scrub(v);
  return { tags: { area, action }, extra };
}

/** Report a caught error (money-path failure, unexpected exception). */
export function reportError(error: unknown, context: ReportContext): void {
  try {
    Sentry.captureException(error, { level: 'error', ...scrubContext(context) });
  } catch {
    /* observability must never break the caller */
  }
}

/**
 * Report an operational alert that isn't an exception — retry exhaustion,
 * reconciliation mismatch, payout reconciliation gap. Defaults to 'error' so it
 * pages the same as an exception; pass 'warning' for softer signals.
 */
export function reportAlert(
  message: string,
  context: ReportContext,
  level: 'warning' | 'error' = 'error',
): void {
  try {
    Sentry.captureMessage(scrub(message), { level, ...scrubContext(context) });
  } catch {
    /* swallow */
  }
}
