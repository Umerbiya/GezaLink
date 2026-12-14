/**
 * Generate `src/rpc/signatures.generated.ts` from the Phase 0 extraction of the
 * live database.
 *
 * Run: `pnpm --filter @Gezalink/api-server generate:signatures`
 *
 * ---------------------------------------------------------------------------
 * Why this is generated and not written
 * ---------------------------------------------------------------------------
 * Each of the 84 RPCs needs four facts to be callable over HTTP: its argument
 * names *in declaration order*, each argument's Postgres type, which arguments
 * have defaults, and whether it is set-returning. Every one of those is a fact
 * about the database, and all four are silently destructive when transcribed
 * wrong:
 *
 *  - **names** are how `callRpcAs` binds (`p_move_in_end`, not `p_move_in_end_date`
 *    — the mobile call site spells the *JS* field the second way);
 *  - **order** is what positional binding depends on;
 *  - **types** are the casts PostgREST used to infer from the catalog. Without
 *    them a JS string bound for a `numeric` fails with "could not determine data
 *    type of parameter" (phase-2-findings §1);
 *  - **set-returning** decides `SELECT * FROM fn(...)` versus `SELECT fn(...)`,
 *    which are two different response shapes.
 *
 * Source of truth is `infra/postgres/extracted/` — the Phase 0 measurement of
 * *live*, not the migration files, which Phase 0 §1 proved cannot rebuild
 * production.
 *
 * **Both the argument list and the `RETURNS` clause come from `functions.sql`**,
 * not from `functions-index.txt`, and that distinction is a bug this generator
 * already shipped once. `extract-live-sql.sh` builds the index with
 * `pg_get_function_identity_arguments()`, which by definition **omits DEFAULT
 * clauses** — it produces the signature you would pass to `DROP FUNCTION`. Parsed
 * from there, all 18 of `create_find_me_request`'s optional arguments look
 * required, and the API answers `{"error":"invalid_input","message":"p_name:
 * Required"}` to a request the database would have accepted. `functions.sql` is
 * `pg_get_functiondef()` output and carries the defaults.
 *
 * `functions-index.txt` is still read, as a cross-check that each function exists
 * live with the same parameter names and types — two independent extractions
 * agreeing is worth more than one.
 *
 * The generated file is committed, so the service builds without a database, and
 * `src/__tests__/registry.test.ts` re-derives the same facts from the extraction
 * at test time — so a stale generated file fails CI rather than production.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { HTTP_MAP } from '../src/rpc/http-map.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');
// `EXTRACTED_DIR` / `SIGNATURES_OUT` (dec-13 R4.4): read a fresh `extract-live-sql.sh --out <dir>` run and write
// somewhere else, to see what a re-extraction would change without touching the committed files.
const EXTRACTED = resolve(process.env.EXTRACTED_DIR ?? resolve(repoRoot, 'infra/postgres/extracted'));
const OUT = resolve(process.env.SIGNATURES_OUT ?? resolve(here, '../src/rpc/signatures.generated.ts'));

export type PgType =
  | 'uuid' | 'uuid[]' | 'text' | 'text[]' | 'integer' | 'numeric'
  | 'boolean' | 'date' | 'jsonb' | 'timestamp with time zone';

export type ArgSpec = { name: string; pgType: PgType; required: boolean };
export type ReturnKind = 'json' | 'jsonb' | 'text' | 'uuid' | 'void' | 'set';

/**
 * Split a Postgres argument list on top-level commas. Not `String.split(',')`:
 * a default like `'ready_to_move'::text` is comma-free but `numeric(10,2)` is
 * not, and `owner_create_listing` has 29 arguments to get wrong.
 */
function splitArgs(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseArgList(body: string): ArgSpec[] {
  return splitArgs(body).map((raw) => {
    // `p_note text DEFAULT NULL::text` → name, type, optional
    const required = !/\sDEFAULT\s/i.test(raw);
    const decl = raw.replace(/\s+DEFAULT\s+[\s\S]*$/i, '').trim();
    // OUT/INOUT parameters would break positional binding; none of the 84 have
    // any, and this asserts rather than silently mis-binding if that changes.
    if (/^(OUT|INOUT|VARIADIC)\s/i.test(decl)) {
      throw new Error(`[generate-signatures] unsupported parameter mode in: ${raw}`);
    }
    const space = decl.indexOf(' ');
    const name = decl.slice(0, space);
    const pgType = decl.slice(space + 1).trim() as PgType;
    return { name, pgType, required };
  });
}

function main(): void {
  const index = readFileSync(resolve(EXTRACTED, 'functions-index.txt'), 'utf8').split('\n');
  const functionsSql = readFileSync(resolve(EXTRACTED, 'functions.sql'), 'utf8');

  const names = Object.keys(HTTP_MAP).sort();
  const rows: string[] = [];
  const pgTypes = new Set<string>();

  for (const name of names) {
    // `pg_get_functiondef` output: the full signature WITH defaults, then RETURNS
    // on the next line. Anchored on the opening paren so `owner_delete_listing`
    // cannot match `owner_delete_listing_media`.
    const createRe = new RegExp(
      `^CREATE OR REPLACE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\\n RETURNS ([^\\n]+)$`,
      'gm',
    );
    const overloads = [...functionsSql.matchAll(createRe)];
    if (overloads.length === 0) throw new Error(`[generate-signatures] ${name} is not in functions.sql`);

    // Several overloads (register_agreement_photo): the route exposes the widest,
    // and an argument is required only if every overload takes it, so a caller
    // who omits the extra ones still reaches the narrower overload.
    const lists = overloads.map((m) => (m[1].trim() ? parseArgList(m[1]) : []));
    const widest = lists.reduce((a, b) => (b.length > a.length ? b : a));
    const args = widest.map((a) => ({
      ...a,
      required: a.required && lists.every((l) => l.some((x) => x.name === a.name)),
    }));
    const returns = overloads[0][2].trim();
    if (overloads.some((m) => m[2].trim() !== returns)) {
      throw new Error(`[generate-signatures] ${name}: overloads return different types`);
    }
    args.forEach((a) => pgTypes.add(a.pgType));

    // Cross-check against the independently-extracted index. It omits defaults
    // (see the header), so only names and types are compared — which is exactly
    // the part that must not drift.
    const indexLines = index.filter((l) => l.startsWith(`${name}(`));
    if (indexLines.length !== overloads.length) {
      throw new Error(`[generate-signatures] ${name}: ${overloads.length} overloads in functions.sql, ${indexLines.length} in functions-index.txt`);
    }
    const shape = (list: ArgSpec[]) => list.map((a) => `${a.name} ${a.pgType}`).join(', ');
    const identities = indexLines.map((line) => {
      const body = line.slice(name.length + 1, line.lastIndexOf(')|'));
      return body.trim() ? parseArgList(body) : [];
    });
    const sorted = (ls: ArgSpec[][]) => ls.map(shape).sort().join(' | ');
    if (sorted(lists) !== sorted(identities)) {
      throw new Error(
        `[generate-signatures] ${name}: functions.sql and functions-index.txt disagree.\n` +
          `  functions.sql:       ${sorted(lists)}\n` +
          `  functions-index.txt: ${sorted(identities)}`,
      );
    }

    const kind: ReturnKind = returns.startsWith('TABLE(') || returns.startsWith('SETOF ')
      ? 'set'
      : (returns as ReturnKind);
    if (!['json', 'jsonb', 'text', 'uuid', 'void', 'set'].includes(kind)) {
      throw new Error(`[generate-signatures] unhandled return type for ${name}: ${returns}`);
    }

    const argLiteral = args
      .map((a) => `{ name: '${a.name}', pgType: '${a.pgType}', required: ${a.required} }`)
      .join(', ');
    rows.push(
      `  ${name}: { returns: '${kind}', args: [${argLiteral ? `\n    ${args
        .map((a) => `{ name: '${a.name}', pgType: '${a.pgType}', required: ${a.required} },`)
        .join('\n    ')}\n  ` : ''}] },`,
    );
  }

  const header = `// GENERATED FILE — do not edit.
//
// Produced by \`apps/api/scripts/generate-signatures.ts\` from
// \`infra/postgres/extracted/{functions-index.txt,functions.sql}\`, the Phase 0
// measurement of the live database. Regenerate with:
//
//   pnpm --filter @Gezalink/api-server generate:signatures
//
// \`src/__tests__/registry.test.ts\` re-derives these from the same extraction, so
// a stale copy of this file fails the test suite rather than production.
//
// ${names.length} functions. Postgres types in use: ${[...pgTypes].sort().join(', ')}.

export type PgType =
${[...pgTypes].sort().map((t) => `  | '${t}'`).join('\n')};

export type ArgSpec = { name: string; pgType: PgType; required: boolean };

/**
 * What \`callRpcAs\` needs: \`json\`/\`jsonb\`/\`text\`/\`uuid\` are scalar returns read
 * from a single \`result\` column, \`void\` is a call made for its effect, and
 * \`set\` means \`RETURNS TABLE(...)\` — which must be called as
 * \`SELECT * FROM fn(...)\` to produce the row array PostgREST returned.
 */
export type ReturnKind = 'json' | 'jsonb' | 'text' | 'uuid' | 'void' | 'set';

export type Signature = { returns: ReturnKind; args: ArgSpec[] };

export const SIGNATURES: Record<string, Signature> = {
`;

  writeFileSync(OUT, `${header}${rows.join('\n')}\n};\n`);
  console.log(`[generate-signatures] wrote ${names.length} signatures to ${OUT}`);
}

main();
