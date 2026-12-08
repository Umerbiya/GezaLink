/**
 * S7.1: the permission matrix coverage report (`pnpm tsx scripts/matrix-coverage.ts`).
 *
 * For every key of `PERMISSION_MATRIX` it prints, as a Markdown table:
 *   - unit: the allow and the deny case in `packages/api/src/__tests__/permissions.test.ts` (`CASES`, which that suite requires for
 *     every key, so a missing one fails there first);
 *   - enforced in: the exported functions (outside tests) whose body calls `assertCan` / `assertCouldAct` / `can` / `authorize*` with the key;
 *   - service tests: the test files (other than the matrix's own two) that call one of those functions, or name the key (a key enforced
 *     in SQL, such as `listing.report`, has no TypeScript call site), AND expect a refusal (`forbidden`, `account_suspended` or a
 *     `*_not_found`), i.e. a deny exercised through the real service rather than the matrix alone.
 *
 * A heuristic over the source text, not a proof: it reads calls, not control flow. Its job is to show which keys have only the unit
 * cases, so the gap is visible in `docs/nov_30/security_review.md`.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { ACTIONS } from '../packages/api/src/core/permissions';

const ROOT = join(__dirname, '..');
const SOURCES = ['packages/api/src', 'apps/api/src', 'apps/portal/lib', 'apps/portal/src'];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const files = SOURCES.flatMap((d) => walk(join(ROOT, d)));
const isTest = (f: string) => /(\.test\.tsx?$|__tests__\/)/.test(f);
const code = files.filter((f) => !isTest(f)).map((f) => ({ f, s: readFileSync(f, 'utf8') }));
const tests = files.filter(isTest).map((f) => ({ f, s: readFileSync(f, 'utf8') }));

const unitTest = readFileSync(join(ROOT, 'packages/api/src/__tests__/permissions.test.ts'), 'utf8');

/** The name of the exported function that encloses `index` in `s`. */
function enclosing(s: string, index: number): string | null {
  const before = s.slice(0, index);
  const re = /export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)|export\s+const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(/g;
  let last: string | null = null;
  for (let m = re.exec(before); m; m = re.exec(before)) last = m[1] ?? m[2] ?? null;
  return last;
}

const REFUSAL = /forbidden|account_suspended|[a-z]+_not_found/;

const rows: string[] = [];
let unitOnly = 0;
for (const key of ACTIONS) {
  const call = new RegExp(`(assertCan|assertCouldAct|couldAct|can|authorize[A-Za-z]*|denialReason)\\([^;]*?'${key.replace('.', '\\.')}'`, 'g');
  const fns = new Set<string>();
  for (const { f, s } of code) {
    for (let m = call.exec(s); m; m = call.exec(s)) {
      const fn = enclosing(s, m.index);
      fns.add(`${fn ?? '(module)'} (${relative(ROOT, f)})`);
    }
  }
  const names = [...fns].map((x) => x.split(' ')[0]).filter((n) => n !== '(module)');
  const keyText = new RegExp(`\\b${key.replace('.', '\\.')}\\b`);
  const serviceTests = tests
    .filter(({ f }) => !/\/permissions(-doc-parity)?\.test\.ts$/.test(f))
    .filter(({ s }) => REFUSAL.test(s) && (names.some((n) => new RegExp(`\\b${n}\\(`).test(s)) || keyText.test(s)))
    .map(({ f }) => relative(ROOT, f));
  const unit = new RegExp(`'${key.replace('.', '\\.')}'`).test(unitTest) ? 'allow + deny' : 'MISSING';
  if (serviceTests.length === 0) unitOnly++;
  rows.push(
    `| \`${key}\` | ${unit} | ${fns.size === 0 ? '**none**' : [...fns].map((x) => `\`${x.split(' ')[0]}\``).join(', ')} | ${serviceTests.length === 0 ? 'unit only' : serviceTests.length} |`,
  );
}

console.log(`| key | unit cases | enforced in | service tests with a refusal |\n|---|---|---|---|\n${rows.join('\n')}`);
console.log(`\n${ACTIONS.length} keys; ${unitOnly} with no service-level refusal test (unit cases only).`);
