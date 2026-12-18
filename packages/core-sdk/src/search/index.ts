/**
 * `@Gezalink/core-sdk/search`: the smart search's shared rules (`docs/architecture/search.md`).
 *
 * The query shape, the text normalization (the SQL `_search_normalize` is its twin), the natural-language reading of the box and the
 * URL codec. Pure; `packages/api-client/src/shared/search-query.ts` carries the same functions for the Expo app, held equal by
 * `__fixtures__/search-query.json`.
 */

export * from './query';
export * from './normalize';
export * from './parse';
export * from './codec';
export * from './schema';
export * from './places';
