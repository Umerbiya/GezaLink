/**
 * The eight v2 modules (master plan §4). `platform` (M8) is not a folder here: it
 * is storage, rate limiting, observability, the job queue and the scheduler, which
 * stay where they are.
 */

export * as admin from './admin';
export * as billing from './billing';
export * as discovery from './discovery';
export * as engagement from './engagement';
export * as identity from './identity';
export * as listings from './listings';
export * as notifications from './notifications';
