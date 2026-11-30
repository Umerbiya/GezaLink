import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Marketplace UI is built from the shadcn primitives in `components/ui` (docs/UI/public_web
 * audit R-01 / R-04): `Button`, `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`. A raw
 * `<button>`, `<input>`, `<select>` or `<textarea>` re-creates the problems that audit found:
 * its own height and radius, no focus ring, no touch target, no error state.
 *
 * The scan covers `components/marketplace/**` and `src/app/[locale]/(public)/**` (which
 * includes `(member)`). `components/ui/**` is excluded: that is where the primitives are defined.
 *
 * The allow-list is empty (Phase 5.10) and stays that way: there is no escape hatch short of
 * adding an entry here, which a reviewer will see. A control a primitive genuinely cannot
 * express goes into `ALLOWED` with the reason, and the stale-entry test removes it once it is gone.
 */
const APP_ROOT = resolve(__dirname, '../../..');
const SCAN_DIRS = ['components/marketplace', 'src/app/[locale]/(public)'];
const RAW = /<(button|input|select|textarea)\b/g;

const ALLOWED: Record<string, number> = {};

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === '__guards__' || name === 'node_modules') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (name.endsWith('.tsx')) files.push(full);
  }
  return files;
}

function rawControlCounts(): Record<string, { total: number; byTag: Record<string, number> }> {
  const out: Record<string, { total: number; byTag: Record<string, number> }> = {};
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(APP_ROOT, dir))) {
      const byTag: Record<string, number> = {};
      for (const m of readFileSync(file, 'utf8').matchAll(RAW)) byTag[m[1]] = (byTag[m[1]] ?? 0) + 1;
      const total = Object.values(byTag).reduce((a, b) => a + b, 0);
      if (total > 0) out[relative(APP_ROOT, file)] = { total, byTag };
    }
  }
  return out;
}

const found = rawControlCounts();

describe('no raw form controls in marketplace UI', () => {
  for (const tag of ['button', 'input', 'select', 'textarea'] as const) {
    it(`no new raw <${tag}> outside the allow-list`, () => {
      const offenders = Object.entries(found)
        .filter(([file, c]) => c.byTag[tag] && !(file in ALLOWED))
        .map(([file, c]) => `${file} (${c.byTag[tag]})`);
      expect(offenders, `use the shadcn primitive instead of a raw <${tag}>`).toEqual([]);
    });
  }

  it('no allow-listed file has more raw controls than recorded', () => {
    const grown = Object.entries(ALLOWED)
      .filter(([file, max]) => (found[file]?.total ?? 0) > max)
      .map(([file, max]) => `${file}: ${found[file].total} > ${max}`);
    expect(grown).toEqual([]);
  });

  it('every allow-list entry still contains a raw control (stale entries fail)', () => {
    const stale = Object.keys(ALLOWED).filter((file) => !found[file]);
    expect(stale, 'remove these from ALLOWED: they are clean now').toEqual([]);
  });

  it('lowers the recorded ceiling when a file loses controls', () => {
    const loose = Object.entries(ALLOWED)
      .filter(([file, max]) => found[file] && found[file].total < max)
      .map(([file, max]) => `${file}: lower ${max} to ${found[file].total}`);
    expect(loose).toEqual([]);
  });
});
