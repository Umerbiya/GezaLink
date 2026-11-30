// GENERATED FILE — do not edit.
//
// Produced by `apps/api/scripts/generate-contracts.ts` from the contracts in
// `packages/core-sdk/src/contracts/` (v2 decision R7). Regenerate with:
//
//   pnpm generate:api
//
// 2 contract endpoints. Unlike ./generated.ts, output types are generated too:
// the server validates every response against the contract's zod schema.
//
// No imports, by design: this file has to type-check under React Native's TS
// config, where there is no Node and no DOM lib beyond `fetch`.

/** How one contract endpoint is addressed. */
export type ContractSpec = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to `/v1`. `:name` segments are filled from the input. */
  path: string;
  auth: 'required' | 'public';
  /** Where the input keys that are not path params travel. */
  source: 'query' | 'body';
  pathParams: readonly string[];
  /** Codes this endpoint can return beyond `invalid_input`, `rate_limited`, `internal_error`. */
  errors: readonly string[];
};

export const CONTRACTS = {
  'locations.listCities': { method: 'GET', path: '/locations/cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
  'locations.listSubCities': { method: 'GET', path: '/locations/sub-cities', auth: 'public', source: 'query', pathParams: [], errors: [] },
} as const satisfies Record<string, ContractSpec>;

export type ContractName = keyof typeof CONTRACTS;

/** What the caller supplies, per contract. */
export type ContractInputs = {
  'locations.listCities': Record<string, never>;
  'locations.listSubCities': Record<string, never>;
};

/** The `data` of a 200 response, per contract. */
export type ContractOutputs = {
  'locations.listCities': Array<{ id: string; name: string }>;
  'locations.listSubCities': Array<{ id: string; name: string; city_id: string; city_name: string }>;
};

/** The endpoint-specific error codes, per contract. */
export type ContractErrors = {
  'locations.listCities': never;
  'locations.listSubCities': never;
};
