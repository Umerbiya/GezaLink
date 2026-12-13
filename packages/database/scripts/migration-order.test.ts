// node:test (run by `pnpm --filter @Gezalink/database test`).
// A new migration must sort after every existing one (AUD-020). Some committed
// migrations are dated after today, so a natural timestamp can sort before them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(here, '..', 'prisma', 'migrations');
const REL = 'packages/database/prisma/migrations';
const BASELINE = '00000000000000_baseline';
const NAME = /^\d{14}_[a-z0-9_]+$/;

const folders = (): string[] =>
  readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((n) => n !== BASELINE)
    .sort();

/** Prisma applies in folder-name order, so strictly increasing means unique and sorted by timestamp. */
export function orderProblems(names: string[]): string[] {
  const problems: string[] = [];
  for (const n of names) if (!NAME.test(n)) problems.push(`${n}: not <14-digit timestamp>_<snake_case_name>`);
  for (let i = 1; i < names.length; i++) {
    const a = names[i - 1].slice(0, 14);
    const b = names[i].slice(0, 14);
    if (a >= b) problems.push(`${names[i]}: timestamp is not after ${names[i - 1]}`);
  }
  return problems;
}

/** Added folders that do not sort after the newest folder on the base branch. */
export function baseProblems(added: string[], baseNames: string[]): string[] {
  const newest = [...baseNames].sort().at(-1);
  if (!newest) return [];
  return added
    .filter((n) => n.slice(0, 14) <= newest.slice(0, 14))
    .map((n) => `${n}: added, but sorts at or before ${newest} (newest on the base branch)`);
}

const git = (args: string[], cwd = here) => execFileSync('git', args, { encoding: 'utf8', cwd }).trim();

describe('migration folder order', () => {
  it('names are valid, unique and strictly increasing', () => {
    assert.deepEqual(orderProblems(folders()), []);
  });

  it('the checker catches a duplicate and a regression', () => {
    assert.equal(orderProblems(['20261201000000_a', '20261201000000_b']).length, 1);
    assert.equal(orderProblems(['20261217100000_a', '20261213000000_x']).length, 1);
  });

  it('the base check catches an added folder that sorts before the base newest', () => {
    assert.equal(baseProblems(['20261213000000_x'], ['20261201160000_a', '20261217100000_b']).length, 1);
    assert.equal(baseProblems(['20261217100001_x'], ['20261201160000_a', '20261217100000_b']).length, 0);
  });

  it('a PR adds only folders that sort after the base branch newest', (t) => {
    // CI sets GITHUB_BASE_REF on a pull_request; MIGRATION_BASE_REF overrides it locally.
    const base = process.env.MIGRATION_BASE_REF || (process.env.GITHUB_BASE_REF && `origin/${process.env.GITHUB_BASE_REF}`);
    if (!base) return t.skip('not a PR (set GITHUB_BASE_REF or MIGRATION_BASE_REF)');
    const top = git(['rev-parse', '--show-toplevel']);
    const baseNames = git(['ls-tree', '--name-only', `${base}:${REL}`], top)
      .split('\n')
      .filter((n) => n && n !== BASELINE && n !== 'migration_lock.toml');
    const added = git(['diff', '--name-only', '--diff-filter=A', `${base}...HEAD`, '--', REL], top)
      .split('\n')
      .map((p) => p.split('/').at(-2) ?? '')
      .filter((n, i, all) => n && n !== 'migrations' && all.indexOf(n) === i);
    assert.deepEqual(baseProblems(added, baseNames), []);
  });
});
