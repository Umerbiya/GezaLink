import * as Sentry from '@sentry/nextjs';

// Edge-runtime Sentry init for the portal (middleware / edge route handlers).
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_ENV || 'development',
  tracesSampleRate: 1.0,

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
