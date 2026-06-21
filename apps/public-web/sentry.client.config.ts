import * as Sentry from '@sentry/nextjs';

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_ENV || 'development',
  
  // Replay may only be enabled for a sample rate
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,

  integrations: [
    Sentry.replayIntegration({
      maskAllText: false,
      blockAllMedia: true,
    }),
  ],

  tracesSampleRate: 1.0,

  beforeSend(event) {
    // Redact PII
    if (event.request?.data) {
      const dataStr = typeof event.request.data === 'string' 
        ? event.request.data 
        : JSON.stringify(event.request.data);
      
      if (dataStr.match(/\+251[0-9]{9}/) || dataStr.match(/[79][0-9]{8}/)) {
        event.request.data = '[REDACTED_PHONE]';
      }
    }
    
    // Also scrub from exception values
    if (event.exception?.values) {
      event.exception.values.forEach(val => {
        if (val.value) {
           val.value = val.value.replace(/\+251[0-9]{9}/g, '[REDACTED_PHONE]');
           val.value = val.value.replace(/[79][0-9]{8}/g, '[REDACTED_PHONE]');
        }
      });
    }

    return event;
  },
});
