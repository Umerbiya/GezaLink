/**
 * Shared by `generate-contracts.ts` and `generate-openapi.ts`: turn a contract's
 * zod schemas into JSON Schema, and JSON Schema into a TypeScript type string.
 *
 * The emitted TypeScript must be import-free (it ships in `packages/api-client`,
 * which type-checks under React Native's config), which is why this goes through
 * JSON Schema rather than emitting `z.infer<…>`. It supports exactly the subset the
 * contracts use and **throws on anything else**, so an unsupported schema is a
 * generator failure the author sees, not a silently wrong client type.
 */

import { contracts, z, type ContractName } from '@Gezalink/core-sdk/contracts';

export type JsonSchema = {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  [key: string]: unknown;
};

export type ContractEntry = (typeof contracts)[ContractName];

export function contractNames(): ContractName[] {
  return (Object.keys(contracts) as ContractName[]).sort();
}

/** The part of a zod → JSON Schema document OpenAPI and the type emitter care about. */
function toJson(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(schema, { io }) as JsonSchema;
  delete json.$schema;
  return json;
}

export const inputSchema = (c: ContractEntry): JsonSchema => toJson(c.input, 'input');
export const outputSchema = (c: ContractEntry): JsonSchema => toJson(c.output, 'output');

const quote = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const isIdent = (s: string): boolean => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s);

export function toTs(schema: JsonSchema, where = 'schema'): string {
  // `z.unknown()` is the empty schema: any JSON value (the details of a check result, S3.2).
  if (Object.keys(schema).length === 0) return 'unknown';
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');

  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return variants.map((v, i) => toTs(v, `${where}|${i}`)).join(' | ');

  if (Array.isArray(schema.type)) return schema.type.map((t) => toTs({ ...schema, type: t }, where)).join(' | ');

  switch (schema.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      if (!schema.items) throw new Error(`[contracts] ${where}: array without items`);
      return `Array<${toTs(schema.items, `${where}[]`)}>`;
    case 'object': {
      const props = schema.properties ?? {};
      const required = new Set(schema.required ?? []);
      const keys = Object.keys(props);
      if (keys.length === 0) {
        if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
          return `Record<string, ${toTs(schema.additionalProperties, `${where}.*`)}>`;
        }
        return 'Record<string, never>';
      }
      const fields = keys.map(
        (k) => `${isIdent(k) ? k : quote(k)}${required.has(k) ? '' : '?'}: ${toTs(props[k], `${where}.${k}`)}`,
      );
      return `{ ${fields.join('; ')} }`;
    }
    default:
      throw new Error(`[contracts] ${where}: unsupported JSON Schema ${JSON.stringify(schema)}`);
  }
}
