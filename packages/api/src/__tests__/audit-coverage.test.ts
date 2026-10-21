/**
 * Oct-19 plan P5.4: every mutating action in the three modules the old TO_BE_IMPLEMENTED list
 * flagged (verification decisions, broker tier and status changes, listing edits) leaves an
 * `audit_logs` row.
 *
 * A function counts as mutating when its body writes (`.create(`, `.update(`, `.updateMany(`,
 * `.delete(`, `$executeRaw`, a transition helper, or an RPC). It must then contain an
 * `auditLog.create` / `auditLog.createMany`, or carry `// audit: n/a — <why>` above it. The reason
 * is required to be a sentence so an opt-out is a claim a reviewer can check. Removing the audit
 * write from one action fails this file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const MODULES = ['verifications.ts', 'lister-verification.ts', 'broker-applications.ts', 'brokers.ts', 'listings.ts'];

const EXPORTED_FN = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm;

/** Each exported function's source, up to the next top-level export, plus the line above it. */
function exportedFunctions(src: string): Array<{ name: string; source: string }> {
  const boundaries = [...src.matchAll(/^export\b/gm)].map((m) => m.index as number);
  return [...src.matchAll(EXPORTED_FN)].map((m) => {
    const start = m.index as number;
    const end = boundaries.find((b) => b > start) ?? src.length;
    const commentStart = src.lastIndexOf('\n', Math.max(0, start - 2)) + 1;
    return { name: m[1], source: src.slice(Math.min(commentStart, start), end) };
  });
}

const MUTATES = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\$executeRaw|\btransition\w*\(|\bsetListingDeal\(|\bcallRpc\w*\(/;
const WRITES_AUDIT = /\bauditLog\.(create|createMany)\s*\(|\bwriteAudit\w*\(/;
const OPT_OUT = /\/\/\s*audit:\s*n\/a\s*[—-]\s*(\S[^\n]{14,})/;

describe('audit coverage (P5.4)', () => {
  for (const file of MODULES) {
    const src = readFileSync(join(SRC, file), 'utf8');
    const fns = exportedFunctions(src);

    it(`${file}: finds its exported actions`, () => {
      expect(fns.length).toBeGreaterThan(0);
    });

    for (const fn of fns) {
      if (!MUTATES.test(fn.source)) continue;
      it(`${file}#${fn.name} writes an audit row or says why not`, () => {
        expect(WRITES_AUDIT.test(fn.source) || OPT_OUT.test(fn.source)).toBe(true);
      });
    }
  }

  it('an opt-out needs a real reason', () => {
    expect(OPT_OUT.test('// audit: n/a — x')).toBe(false);
    expect(OPT_OUT.test('// audit: n/a — the row is written by the SQL function it calls')).toBe(true);
  });
});
