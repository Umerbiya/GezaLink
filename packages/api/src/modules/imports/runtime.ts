/**
 * `imports` — the production dependencies of the media pipeline (R2 and the `sharp` decoder), built when first needed. Plain server module
 * (not `'use server'`); `actions.ts` and `apps/api` both take it from here.
 */
import { inspectImage } from './inspect-image';
import { r2ImportStorage } from './r2-storage';
import type { ImportMediaDeps } from './storage-port';

let cached: ImportMediaDeps | undefined;

export function importMediaDeps(): ImportMediaDeps {
  cached ??= { storage: r2ImportStorage(), inspectImage };
  return cached;
}
