/**
 * v2 S0.4: every Server Action in `modules/*\/actions.ts` and every contract handler in
 * `apps/api` reaches the authorization matrix.
 *
 * This generalizes `public-actions-permissions.test.ts` (the v1 `public/*` scan) to the v2 shape.
 * There, an exported function authorizes in its own body, so a regex over its text is enough. Here
 * an action is a thin wrapper and the service it calls holds the `assertCan`, so `permission-scan.ts`
 * parses the files and follows the calls. The rule is the same one: reach `assertCan` (or
 * `assertCouldAct` / `authorize*`), or carry `// permissions: n/a — <reason>` with a reason, and an
 * opt-out on something that also authorizes is stale.
 *
 * Part 1: the real tree. Part 2: the scanner against deliberately bad fixtures, written to a temp
 * directory, so the proof that the scan can fail stays in the suite without a bad file in the repo.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTRACT_NAMES } from '@Gezalink/core-sdk/contracts';
import { MODULES_ROOT, createScanner } from './permission-scan';

const CONTRACT_ROUTES = join(__dirname, '..', '..', '..', '..', 'apps', 'api', 'src', 'routes', 'v1', 'contracts.ts');

const HOW_TO_FIX =
  'call assertCan(actor, <key>, resource) in the service (a v2 action must reach it), or add "// permissions: n/a — <why>" with a real reason';

describe('modules/*/actions.ts', () => {
  const scanner = createScanner();
  const moduleDirs = readdirSync(MODULES_ROOT).filter((d) => statSync(join(MODULES_ROOT, d)).isDirectory()).sort();

  it('finds the eight v2 modules (the scan cannot pass vacuously)', () => {
    expect(moduleDirs).toEqual(['admin', 'billing', 'discovery', 'engagement', 'identity', 'imports', 'listings', 'notifications']);
  });

  for (const dir of moduleDirs) {
    describe(dir, () => {
      const file = join(MODULES_ROOT, dir, 'actions.ts');
      const { fns, unanalyzable, useServer } = scanner.exportsOf(file);

      it('has nothing the scan cannot see (only `export async function`, `export const f = () =>` and types)', () => {
        expect(unanalyzable, `${dir}/actions.ts exports a value or re-export the scan cannot follow`).toEqual([]);
      });

      it("is a 'use server' file as soon as it exports an action", () => {
        if (fns.length > 0) expect(useServer, `${dir}/actions.ts exports actions but has no 'use server' directive`).toBe(true);
      });

      for (const fn of fns) {
        it(`${fn.name} reaches the matrix or states why it need not`, () => {
          const v = scanner.verdict(fn);
          expect(v.asserts || v.optsOut, `${dir}/actions.ts#${fn.name}: ${HOW_TO_FIX}`).toBe(true);
        });
        it(`${fn.name} carries no stale opt-out`, () => {
          expect(scanner.verdict(fn).staleOptOut, `${dir}/actions.ts#${fn.name} opts out but also reaches the matrix`).toBe(false);
        });
      }
    });
  }
});

describe('contract handlers (apps/api/src/routes/v1/contracts.ts)', () => {
  const scanner = createScanner();
  const handlers = scanner.objectEntries(CONTRACT_ROUTES, 'HANDLERS');

  it('has one handler per declared contract (the scan cannot pass vacuously)', () => {
    expect(handlers.map((h) => h.name).sort()).toEqual([...CONTRACT_NAMES].sort());
    expect(handlers.length).toBeGreaterThan(0);
  });

  for (const handler of handlers) {
    describe(handler.name, () => {
      it('is a one-liner into a module service, not inline logic', () => {
        expect(scanner.delegatesToModule(handler), `${handler.name} must call a function exported from packages/api/src/modules/<m>`).toBe(true);
      });
      it('reaches the matrix or states why it need not', () => {
        const v = scanner.verdict(handler);
        expect(v.asserts || v.optsOut, `${handler.name}: ${HOW_TO_FIX}`).toBe(true);
      });
      it('carries no stale opt-out', () => {
        expect(scanner.verdict(handler).staleOptOut).toBe(false);
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------
// The scanner must be able to fail. Each case below is a bad (or good) module written to a
// temp directory and scanned with the same code that scans the real tree.
// ---------------------------------------------------------------------------------------------

describe('the scanner against fixtures', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const r of roots) rmSync(r, { recursive: true, force: true });
  });

  /** Writes `files` (paths relative to a fresh `modules/` root) and returns a scanner over them. */
  function fixture(files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), 'perm-scan-'));
    roots.push(root);
    const modules = join(root, 'modules');
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(modules, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, body);
    }
    return { modules, scanner: createScanner(modules) };
  }

  const INDEX = `export { list, remove } from './service';\n`;

  /** The shape of a real module: an action wrapper over a service, the module index between them. */
  function moduleWith(service: string, actions: string) {
    return fixture({
      'm/service.ts': service,
      'm/index.ts': INDEX,
      'm/actions.ts': `'use server';\nimport { list, remove } from './service';\n${actions}`,
    });
  }
  const ACTION = `export async function removeThing(id: string) { return remove(null as never, null as never, id); }\n`;

  const verdictOf = (service: string, actions = ACTION) => {
    const { modules, scanner } = moduleWith(service, actions);
    const { fns } = scanner.exportsOf(join(modules, 'm', 'actions.ts'));
    expect(fns.length).toBe(1);
    return scanner.verdict(fns[0]);
  };

  it('passes an action whose service calls assertCan', () => {
    const v = verdictOf(`export async function remove(tx: unknown, actor: unknown, id: string) { assertCan(actor, 'thing.remove', {}); }\nexport async function list() {}\n`);
    expect(v).toEqual({ asserts: true, optsOut: false, staleOptOut: false });
  });

  it('passes when the assertCan sits in a non-exported helper the service calls', () => {
    const v = verdictOf(
      `function guard(actor: unknown) { assertCan(actor, 'thing.remove', {}); }\nexport async function remove(tx: unknown, actor: unknown, id: string) { guard(actor); }\nexport async function list() {}\n`,
    );
    expect(v.asserts).toBe(true);
  });

  it('FAILS an action whose service never authorizes', () => {
    const v = verdictOf(`export async function remove(tx: unknown, actor: unknown, id: string) { await tx; }\nexport async function list() {}\n`);
    expect(v.asserts || v.optsOut).toBe(false);
  });

  it('FAILS when assertCan appears only in a comment or a string', () => {
    const v = verdictOf(
      `export async function remove(tx: unknown, actor: unknown, id: string) {\n  // TODO call assertCan(actor, 'thing.remove') here\n  const note = "assertCan(actor)";\n  return note;\n}\nexport async function list() {}\n`,
    );
    expect(v.asserts || v.optsOut).toBe(false);
  });

  it('FAILS when the only check is the boolean can() whose answer nothing uses', () => {
    const v = verdictOf(`export async function remove(tx: unknown, actor: unknown, id: string) { can(actor, 'thing.remove'); }\nexport async function list() {}\n`);
    expect(v.asserts || v.optsOut).toBe(false);
  });

  it('accepts a stated opt-out with a reason, in the service', () => {
    const v = verdictOf(
      `export async function remove(tx: unknown, actor: unknown, id: string) {\n  // permissions: n/a — confined to the signed-in user's own row by RLS\n}\nexport async function list() {}\n`,
    );
    expect(v.optsOut).toBe(true);
  });

  it('FAILS an opt-out with no real reason', () => {
    const v = verdictOf(`export async function remove(tx: unknown, actor: unknown, id: string) {\n  // permissions: n/a — ok\n}\nexport async function list() {}\n`);
    expect(v.asserts || v.optsOut).toBe(false);
  });

  it('flags an opt-out on a function that also authorizes as stale', () => {
    const actions = `// permissions: n/a — claims no matrix row although the service has one\nexport async function removeThing(id: string) { return remove(null as never, null as never, id); }\n`;
    const v = verdictOf(`export async function remove(tx: unknown, actor: unknown, id: string) { assertCan(actor, 'thing.remove', {}); }\nexport async function list() {}\n`, actions);
    expect(v.staleOptOut).toBe(true);
  });

  it('sees an arrow-function export (it cannot hide from the scan) and flags it', () => {
    const { modules, scanner } = moduleWith(
      `export async function remove() {}\nexport async function list() {}\n`,
      `export const removeThing = async (id: string) => remove(null as never, null as never, id);\n`,
    );
    const { fns } = scanner.exportsOf(join(modules, 'm', 'actions.ts'));
    expect(fns.map((f) => f.name)).toEqual(['removeThing']);
    const v = scanner.verdict(fns[0]);
    expect(v.asserts || v.optsOut).toBe(false);
  });

  it('reports exports it cannot analyze instead of skipping them', () => {
    const { modules, scanner } = moduleWith(
      `export async function remove() {}\nexport async function list() {}\n`,
      `export const PAGE_SIZE = 20;\nexport { list as listThings } from './service';\nexport default async function sneaky() {}\n`,
    );
    const { unanalyzable } = scanner.exportsOf(join(modules, 'm', 'actions.ts'));
    // a value, a default export and a re-export all have no body to read, so each is reported
    expect(unanalyzable).toEqual(expect.arrayContaining(['PAGE_SIZE', 'export default', 'listThings']));
  });

  it("knows a file without the 'use server' directive", () => {
    const { modules, scanner } = fixture({ 'm/actions.ts': `export async function a() {}\n` });
    expect(scanner.exportsOf(join(modules, 'm', 'actions.ts')).useServer).toBe(false);
  });

  describe('contract handlers', () => {
    const handlerFile = (body: string) =>
      fixture({
        'm/service.ts': `export async function good() { assertCan(null as never, 'x.y', {}); }\nexport async function bad() {}\n`,
        'm/index.ts': `export { good, bad } from './service';\n`,
        '../routes/contracts.ts': `import * as m from '${'@Gezalink/api/modules/m'}';\nexport const HANDLERS = {\n${body}\n};\n`,
      });
    const entries = (body: string) => {
      const { modules, scanner } = handlerFile(body);
      return { scanner, handlers: scanner.objectEntries(join(modules, '..', 'routes', 'contracts.ts'), 'HANDLERS') };
    };

    it('passes a one-liner into a service that authorizes', () => {
      const { scanner, handlers } = entries(`  'x.good': ({ tx }) => m.good(tx),`);
      expect(scanner.delegatesToModule(handlers[0])).toBe(true);
      expect(scanner.verdict(handlers[0]).asserts).toBe(true);
    });

    it('FAILS a handler into a service that never authorizes', () => {
      const { scanner, handlers } = entries(`  'x.bad': ({ tx }) => m.bad(tx),`);
      const v = scanner.verdict(handlers[0]);
      expect(v.asserts || v.optsOut).toBe(false);
    });

    it('FAILS a handler with inline logic that calls no module service', () => {
      const { scanner, handlers } = entries(`  'x.inline': async ({ tx }) => { await tx; return []; },`);
      expect(scanner.delegatesToModule(handlers[0])).toBe(false);
    });

    it('FAILS a handler that authorizes inline but still skips the service', () => {
      const { scanner, handlers } = entries(`  'x.inline': async ({ actor }) => { assertCan(actor, 'x.y', {}); return []; },`);
      expect(scanner.delegatesToModule(handlers[0])).toBe(false);
    });
  });
});
