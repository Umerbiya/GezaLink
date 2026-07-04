import * as Sentry from '@sentry/nextjs';

// §6.3 — initialize Sentry for the portal's server + edge runtimes so server
// actions, route handlers (incl. crons), and the @kiraylink/api
// reportError/reportAlert helpers report to Sentry.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('../sentry.server.config');
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config');
  }
}

// Captures errors thrown in RSCs, route handlers, and server actions.
export const onRequestError = Sentry.captureRequestError;
