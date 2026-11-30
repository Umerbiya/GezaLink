/**
 * Generate `packages/api-client/src/contracts.generated.ts` from the contracts in
 * `packages/core-sdk/src/contracts/` — v2 decision R7, S0.3.
 *
 * Run: `pnpm --filter @Gezalink/api-server generate:contracts`
 *
 * Emits the route table (method, path, auth, where the input travels, which keys are
 * path params, the endpoint's error codes) and one input type and one output type per
 * contract. Unlike `generate-client.ts`, the **return types are generated too**: a
 * contract states its output shape, and the server enforces it on every response.
 *
 * No imports, by design — the file must type-check under React Native's TS config
 * (`pnpm --filter @Gezalink/api-client type-check:rn`).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contracts } from '@Gezalink/core-sdk/contracts';

import { contractNames, inputSchema, outputSchema, toTs } from './contract-schema.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../../packages/api-client/src/contracts.generated.ts');

function main(): void {
  const names = contractNames();

  const routes = names.map((name) => {
    const c = contracts[name];
    const pathParams = c.pathParams.map((p) => `'${p}'`).join(', ');
    const errors = c.errors.map((e) => `'${e}'`).join(', ');
    return (
      `  '${name}': { method: '${c.method}', path: '${c.path}', auth: '${c.auth}', ` +
      `source: '${c.source}', pathParams: [${pathParams}], errors: [${errors}] },`
    );
  });

  const inputs = names.map((n) => `  '${n}': ${toTs(inputSchema(contracts[n]), `${n}.input`)};`);
  const outputs = names.map((n) => `  '${n}': ${toTs(outputSchema(contracts[n]), `${n}.output`)};`);
  const errorCodes = names.map((n) => {
    const e = contracts[n].errors;
    return `  '${n}': ${e.length ? e.map((x) => `'${x}'`).join(' | ') : 'never'};`;
  });

  const file = `// GENERATED FILE — do not edit.
//
// Produced by \`apps/api/scripts/generate-contracts.ts\` from the contracts in
// \`packages/core-sdk/src/contracts/\` (v2 decision R7). Regenerate with:
//
//   pnpm generate:api
//
// ${names.length} contract endpoint${names.length === 1 ? '' : 's'}. Unlike ./generated.ts, output types are generated too:
// the server validates every response against the contract's zod schema.
//
// No imports, by design: this file has to type-check under React Native's TS
// config, where there is no Node and no DOM lib beyond \`fetch\`.

/** How one contract endpoint is addressed. */
export type ContractSpec = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to \`/v1\`. \`:name\` segments are filled from the input. */
  path: string;
  auth: 'required' | 'public';
  /** Where the input keys that are not path params travel. */
  source: 'query' | 'body';
  pathParams: readonly string[];
  /** Codes this endpoint can return beyond \`invalid_input\`, \`rate_limited\`, \`internal_error\`. */
  errors: readonly string[];
};

export const CONTRACTS = {
${routes.join('\n')}
} as const satisfies Record<string, ContractSpec>;

export type ContractName = keyof typeof CONTRACTS;

/** What the caller supplies, per contract. */
export type ContractInputs = {
${inputs.join('\n')}
};

/** The \`data\` of a 200 response, per contract. */
export type ContractOutputs = {
${outputs.join('\n')}
};

/** The endpoint-specific error codes, per contract. */
export type ContractErrors = {
${errorCodes.join('\n')}
};
`;

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, file);
  console.log(`[generate-contracts] wrote ${names.length} contracts to ${OUT}`);
}

main();
