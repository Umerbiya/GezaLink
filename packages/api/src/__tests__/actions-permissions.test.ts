/**
 * Phase 2.1 acceptance, second half: "No Server Action in
 * `packages/api/src/actions/` lacks an `assertCan` call. Enforced by a
 * lint-style test that scans the folder."
 *
 * This is a source scan, not a type check, because the thing being enforced is
 * a *call site* convention: every exported Server Action resolves the actor,
 * then asks the one matrix. A wrapper that forgets is the defect this phase
 * exists to remove (`workflow_diagnosis.md` §6.8, §6.12 — gates that checked a
 * role list and no ownership, or nothing at all).
 *
 * `src/actions/` is created by Phase 2.2.
 *
 * An action that genuinely has no actor to authorize — a public marketplace
 * entry point whose authorization lives in a `SECURITY DEFINER` RPC keyed on
 * `_actor_customer()` — opts out with a single line directly above it:
 *
 *     // permissions: n/a — <why>
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ACTIONS_DIR = join(__dirname, '..', 'actions');

/** `export async function name(` / `export function name(` at the top level. */
const EXPORTED_FN = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm;
/** Any top-level `export` — used to find where one function's source ends. */
const TOP_LEVEL_EXPORT = /^export\b/gm;

/**
 * `couldAct` counts, added by Phase 2.2. It is the resource-free pre-flight a
 * thin wrapper can run before the domain function has loaded the row (a customer
 * has no city of its own; its requirements do), and it reaches the same matrix.
 * Note what that means for this scan: it proves every action asks the matrix,
 * not that every action asks it about the right row. The per-row grant is
 * enforced inside the domain function, in the write transaction, on facts loaded
 * there — see `domain/permissions.ts#couldAct`.
 */
const AUTHORIZES = /\bassertCan\s*\(|\bcan\s*\(|\bcouldAct\s*\(/;
const OPT_OUT = /\/\/\s*permissions:\s*n\/a\b/;

function sourceFiles(): string[] {
  return readdirSync(ACTIONS_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && f !== 'index.ts')
    .sort();
}

interface ExportedAction {
  file: string;
  name: string;
  /** The function's source, plus the comment line immediately above it. */
  source: string;
}

function exportedActions(file: string, src: string): ExportedAction[] {
  const boundaries: number[] = [];
  for (const m of src.matchAll(TOP_LEVEL_EXPORT)) boundaries.push(m.index as number);

  const out: ExportedAction[] = [];
  for (const m of src.matchAll(EXPORTED_FN)) {
    const start = m.index as number;
    const end = boundaries.find((b) => b > start) ?? src.length;
    // Include the preceding line so an opt-out comment counts as attached.
    const commentStart = src.lastIndexOf('\n', Math.max(0, start - 2)) + 1;
    out.push({ file, name: m[1], source: src.slice(Math.min(commentStart, start), end) });
  }
  return out;
}

describe('packages/api/src/actions', () => {
  // Phase 2.2 created the folder. Asserting it is there keeps the scan from
  // passing vacuously if it is ever renamed or moved out from under this suite.
  it('exists', () => {
    expect(existsSync(ACTIONS_DIR)).toBe(true);
  });
  if (!existsSync(ACTIONS_DIR)) return;

  const files = sourceFiles();

  it('holds at least one action module', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    const src = readFileSync(join(ACTIONS_DIR, file), 'utf8');
    const actions = exportedActions(file, src);

    describe(file, () => {
      it("is a 'use server' module", () => {
        expect(src.trimStart().startsWith("'use server'") || src.trimStart().startsWith('"use server"')).toBe(true);
      });

      it('exports at least one function', () => {
        // A file matching nothing would otherwise pass the scan vacuously.
        expect(actions.length).toBeGreaterThan(0);
      });

      it('reaches the permissions matrix', () => {
        const optedOutEverywhere = actions.every((a) => OPT_OUT.test(a.source));
        if (optedOutEverywhere) return;
        expect(/from '\.\.\/domain(\/permissions)?'/.test(src)).toBe(true);
      });

      for (const action of actions) {
        it(`${action.name} authorizes through can()/assertCan()`, () => {
          if (OPT_OUT.test(action.source)) return;
          expect(AUTHORIZES.test(action.source), `${file}#${action.name} has no can()/assertCan() call`).toBe(true);
        });
      }
    });
  }
});
