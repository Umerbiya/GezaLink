/**
 * dec-8 M6 (GAP-003): every key in `FLAG_KEYS` has a production reader.
 *
 * `/admin/flags` lets Admin switch any listed key. A key that nothing reads is a switch that does nothing, and the one that matters
 * most is the billing kill switch of the launch checklist. So: for each key, some non-test source file in `apps`, `packages` or
 * `marketplace-app/src` must hold the key as a string literal, outside a comment (a migration's name or a doc line that mentions the
 * key is not a reader). Adding a key to `FLAG_KEYS` means adding the code that asks for it in the same change.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { FLAG_KEYS } from '@Gezalink/core-sdk';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../../../..');
const ROOTS = ['apps', 'packages', 'marketplace-app/src'];
const SKIP_DIRS = new Set(['node_modules', '.next', '.turbo', 'dist', 'build', 'coverage', '__tests__', 'migrations', 'migrations_archive', 'generated']);
/** The definition itself is not a reader. */
const DEFINITION = 'packages/core-sdk/src/feature-flags/index.ts';

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec|db\.test)\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(path);
    }
  }
  return out;
}

/** Drops block and line comments, so a mention in prose is not counted. (A `//` inside a URL string is dropped too; harmless here.) */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('feature flag readers', () => {
  const files = ROOTS.flatMap((root) => sourceFiles(join(repoRoot, root))).filter((f) => relative(repoRoot, f) !== DEFINITION);
  const code = new Map(files.map((f) => [relative(repoRoot, f), stripComments(readFileSync(f, 'utf8'))]));

  it('scans a believable number of files', () => {
    expect(code.size).toBeGreaterThan(500);
  });

  it.each([...FLAG_KEYS])('%s is read by production code', (key) => {
    const literal = new RegExp(`['"\`]${key}['"\`]`);
    const readers = [...code].filter(([, text]) => literal.test(text)).map(([path]) => path);
    expect(readers, `no production code reads the flag ${key}: wire it, or delete it from FLAG_KEYS and add a migration that deletes its row`).not.toEqual([]);
  });

  it('the billing kill switch is read by the service layer, not only by a client', () => {
    for (const key of ['v2_billing', 'v2_boosts', 'v2_subscriptions']) {
      const literal = new RegExp(`['"\`]${key}['"\`]`);
      const servers = [...code].filter(([path, text]) => path.startsWith('packages/api/src/modules/billing/') && literal.test(text));
      expect(servers.length, key).toBeGreaterThan(0);
    }
  });

  it('the keys that were deleted as unread stay deleted', () => {
    for (const key of ['v1_partner_sunset_notice', 'v2_admin_console', 'v2_moderation']) {
      expect((FLAG_KEYS as readonly string[]).includes(key), key).toBe(false);
    }
  });
});
