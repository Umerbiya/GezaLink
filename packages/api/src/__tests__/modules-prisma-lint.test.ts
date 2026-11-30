/**
 * v2 S0.4: the lint rule that keeps the bare Prisma client out of `modules/**`.
 *
 * A bare `prisma.*` call runs as `service_role` (BYPASSRLS), so a request path that makes one
 * returns every user's rows and raises nothing. The rule in `eslint.config.mjs` is the only thing
 * standing between a module and that mistake, and a lint config can be edited out of existence
 * without any test noticing. So this lints in-memory fixtures through the real config: each bad
 * form must be an error, and the three legal shapes must not be. No fixture file touches the tree.
 */
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const PACKAGE_ROOT = join(__dirname, '..', '..');
const eslint = new ESLint({ cwd: PACKAGE_ROOT });

async function errorsFor(code: string, relPath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(PACKAGE_ROOT, relPath) });
  return result.messages.filter((m) => m.severity === 2).map((m) => `${m.ruleId}: ${m.message}`);
}

const MODULE_FILE = 'src/modules/admin/service.ts';

describe('modules/** may not import the bare Prisma client', () => {
  const BAD: Record<string, string> = {
    'a named import': `import { prisma } from '@Gezalink/database';\nexport const a = prisma;`,
    'a default import from a subpath': `import prisma from '@Gezalink/database/client';\nexport const a = prisma;`,
    'a re-export': `export { prisma } from '@Gezalink/database';`,
    'a namespace import': `import * as db from '@Gezalink/database';\nexport const a = db;`,
    'a dynamic import()': `export const a = async () => (await import('@Gezalink/database')).prisma;`,
    'a require()': `declare const require: (s: string) => unknown;\nexport const a = require('@Gezalink/database/client');`,
  };

  for (const [label, code] of Object.entries(BAD)) {
    it(`rejects ${label}`, async () => {
      const errors = await errorsFor(code, MODULE_FILE);
      expect(errors.some((e) => /bare Prisma client/.test(e)), errors.join('\n') || 'no error reported').toBe(true);
    });
  }

  it('still rejects `prisma as any` inside modules (the older rule is not lost)', async () => {
    const errors = await errorsFor(`declare const prisma: unknown;\nexport const a = prisma as any;`, MODULE_FILE);
    expect(errors.some((e) => /cast the Prisma client to any/.test(e))).toBe(true);
  });

  it('allows a type-only import (a type cannot open a query)', async () => {
    const errors = await errorsFor(`import type { Prisma } from '@Gezalink/database';\nexport type A = Prisma.UserWhereInput;`, MODULE_FILE);
    expect(errors).toEqual([]);
  });

  it('exempts *.db.test.ts, which builds fixtures as the owner on purpose', async () => {
    const errors = await errorsFor(
      `import { prisma } from '@Gezalink/database';\nexport const a = prisma;`,
      'src/modules/admin/__tests__/flags.db.test.ts',
    );
    expect(errors).toEqual([]);
  });

  it('does not reach outside modules/ (core/ and the v1 files keep their prisma imports)', async () => {
    const errors = await errorsFor(`import { prisma } from '@Gezalink/database';\nexport const a = prisma;`, 'src/core/actor.ts');
    expect(errors).toEqual([]);
  });
});
