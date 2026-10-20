import * as Sentry from '@sentry/nextjs';

// §6.3 — initialize Sentry for the portal's server + edge runtimes so server
// actions, route handlers (incl. crons), and the @Gezalink/api
// reportError/reportAlert helpers report to Sentry.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Throws (and so stops `next start`) when production is missing REDIS_URL.
    (await import('./boot-env')).assertPortalEnv();
    await import('../sentry.server.config');
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config');
  }
}

// Captures errors thrown in RSCs, route handlers, and server actions.
export const onRequestError = Sentry.captureRequestError;
