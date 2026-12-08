/**
 * The shared-store rate limits in front of Better Auth now live in `@Gezalink/api/auth-limits`, so the portal's `/api/auth/*` and
 * this service's `/v1/auth/*` read one table (dec-8 M1). Re-exported here so `server.ts` and its tests keep one local import.
 */

export { AUTH_LIMITS, GENERIC_POST_LIMIT, authRequestAllowed, normalizeAuthPath } from '@Gezalink/api/auth-limits';
