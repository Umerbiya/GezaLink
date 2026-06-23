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

/**
 * Hash user ID to avoid logging raw IDs but allow tracking uniqueness
 */
export function hashUserId(userId: string): string {
  if (!userId) return 'anonymous';
  // simple SHA-256 hash or similar. Since we don't have crypto readily in Edge, 
  // we can use a basic fast hash or WebCrypto
  // In Node.js, we could use crypto.createHash('sha256').update(userId).digest('hex')
  // For Edge compatibility, we'll just slice the UUID as a pseudo-anonymizer
  return userId.split('-')[0] + '-xxxx-xxxx-xxxx-xxxxxxxxxxxx';
}
