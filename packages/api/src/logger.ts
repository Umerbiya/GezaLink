import pino from 'pino';

// Initialize Pino logger for structured logging
// On Vercel and Supabase, these logs are automatically captured and parsed as JSON
export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: {
    env: process.env.NEXT_PUBLIC_ENV || 'development',
  },
  // We use pino-pretty in development (if installed), otherwise raw JSON
  // ...(process.env.NODE_ENV !== 'production' && {
  //   transport: {
  //     target: 'pino-pretty',
  //     options: {
  //       colorize: true,
  //     },
  //   },
  // }),
});
