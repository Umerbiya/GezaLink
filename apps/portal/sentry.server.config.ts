import * as Sentry from '@sentry/nextjs';

// Server-runtime Sentry init for the portal (§6.3). Initialized from
// src/instrumentation.ts so server actions, route handlers, and the
// `reportError`/`reportAlert` helpers in @kiraylink/api report here.
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_ENV || 'development',
  tracesSampleRate: 1.0,

  // PII scrub: strip Ethiopian phone numbers from exception values and request
  // bodies before they leave the process (mirrors the public-web configs).
  beforeSend(event) {
    if (event.request?.data) {
      const dataStr =
        typeof event.request.data === 'string'
          ? event.request.data
          : JSON.stringify(event.request.data);

      if (dataStr.match(/\+251[0-9]{9}/) || dataStr.match(/[79][0-9]{8}/)) {
        event.request.data = '[REDACTED_PHONE]';
      }
    }

    if (event.exception?.values) {
      event.exception.values.forEach((val) => {
        if (val.value) {
          val.value = val.value.replace(/\+251[0-9]{9}/g, '[REDACTED_PHONE]');
          val.value = val.value.replace(/[79][0-9]{8}/g, '[REDACTED_PHONE]');
        }
      });
    }

    return event;
  },
});
