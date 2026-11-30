/**
 * S0.3: the module scaffold (master plan §4) and the `core/` move.
 *
 * Structural only. The behavioural tests for each file travel with the file.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as coreActor from '../core/actor';
import * as coreErrors from '../core/errors';
import * as corePermissions from '../core/permissions';
import * as domainActor from '../domain/actor';
import * as domainErrors from '../domain/errors';
import * as domainPermissions from '../domain/permissions';

const SRC = join(import.meta.dirname, '..');

const MODULES = ['identity', 'listings', 'discovery', 'billing', 'engagement', 'notifications', 'admin'] as const;
const FILES = ['service.ts', 'queries.ts', 'transitions.ts', 'actions.ts', 'index.ts', 'README.md'] as const;

describe('modules scaffold', () => {
  for (const m of MODULES) {
    it(`${m} has every file the layout requires`, () => {
      for (const f of FILES) {
        expect(existsSync(join(SRC, 'modules', m, f)), `modules/${m}/${f}`).toBe(true);
      }
    });

    it(`${m}/README.md states ownership from master plan §4`, () => {
      const readme = readFileSync(join(SRC, 'modules', m, 'README.md'), 'utf8');
      expect(readme).toMatch(/\*\*Owns \(tables\)\*\*/);
      expect(readme).toMatch(/\*\*Depends on\*\*/);
      expect(readme).toContain('master_plan.md');
    });
  }
});

describe('core/ re-exports (nothing breaks yet)', () => {
  it('domain/* re-exports the very same bindings as core/*', () => {
    // Identity, not equality: `instanceof PermissionDeniedError` and `vi.mock` of the
    // old path must keep working for every existing importer.
    for (const [oldMod, newMod] of [
      [domainPermissions, corePermissions],
      [domainActor, coreActor],
      [domainErrors, coreErrors],
    ] as const) {
      expect(Object.keys(oldMod).sort()).toEqual(Object.keys(newMod).sort());
      for (const key of Object.keys(newMod) as (keyof typeof newMod)[]) {
        expect(oldMod[key as never], String(key)).toBe(newMod[key]);
      }
    }
  });

  it('core/authorize.ts exists next to the other three', () => {
    expect(existsSync(join(SRC, 'core', 'authorize.ts'))).toBe(true);
    expect(existsSync(join(SRC, 'domain', 'authorize.ts'))).toBe(true);
  });
});
