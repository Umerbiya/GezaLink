/**
 * The generated files are not stale.
 *
 * §3.3's promise is "one declaration, three consumers" — routes,
 * `packages/api-client`, and the OpenAPI document all derived from the registry.
 * That promise is only worth anything if the two *committed* generated artefacts
 * actually match the registry they claim to come from. A generator nobody reruns
 * produces a client that silently describes last week's API.
 *
 * So this re-runs each generator in memory and compares its output to the file on
 * disk, byte for byte. A drift is a test failure naming the command to fix it, not
 * a runtime surprise in an Expo build.
 *
 * `signatures.generated.ts` is covered differently, by `registry.test.ts`, which
 * re-derives every signature from the live extraction rather than re-running the
 * generator — a stronger check, and the right one there because that file's source
 * of truth is the database rather than the registry.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const apiRoot = resolve(import.meta.dirname, '../..');
const repoRoot = resolve(apiRoot, '../..');

/**
 * Run a generator in a temporary output location and return what it produced.
 *
 * The generators write to fixed paths, so rather than redirecting them this runs
 * them for real and compares against git's view of the file — `git diff --exit-code`
 * on the generated paths. That also catches a hand edit to a generated file, which
 * is the more common way these drift.
 */
function gitIsClean(paths: string[]): { clean: boolean; diff: string } {
  try {
    execFileSync('git', ['diff', '--exit-code', '--', ...paths], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { clean: true, diff: '' };
  } catch (error) {
    const e = error as { stdout?: Buffer };
    return { clean: false, diff: e.stdout?.toString() ?? '(no diff captured)' };
  }
}

function run(script: string): void {
  execFileSync('npx', ['tsx', script], { cwd: apiRoot, stdio: ['ignore', 'pipe', 'pipe'] });
}

describe('generated artefacts are current', () => {
  it('openapi.json matches the registry', () => {
    const before = readFileSync(join(apiRoot, 'openapi.json'), 'utf8');
    run('scripts/generate-openapi.ts');
    const after = readFileSync(join(apiRoot, 'openapi.json'), 'utf8');
    expect(
      after,
      'openapi.json is stale — run `pnpm --filter @Gezalink/api-server generate:openapi`',
    ).toBe(before);
  });

  it('packages/api-client/src/generated.ts matches the registry', () => {
    const path = join(repoRoot, 'packages/api-client/src/generated.ts');
    const before = readFileSync(path, 'utf8');
    run('scripts/generate-client.ts');
    const after = readFileSync(path, 'utf8');
    expect(
      after,
      'the client is stale — run `pnpm --filter @Gezalink/api-server generate:client`',
    ).toBe(before);
  });

  it('packages/api-client/src/contracts.generated.ts matches the contracts', () => {
    // R7: the contract-first half of the client. Generated from the zod schemas in
    // `packages/core-sdk/src/contracts/`, so editing a contract without rerunning
    // `pnpm generate:api` fails here instead of shipping a client that describes the
    // previous shape.
    const path = join(repoRoot, 'packages/api-client/src/contracts.generated.ts');
    const before = readFileSync(path, 'utf8');
    run('scripts/generate-contracts.ts');
    const after = readFileSync(path, 'utf8');
    expect(
      after,
      'the contract client is stale — run `pnpm generate:api` (or `pnpm --filter @Gezalink/api-server generate:contracts`)',
    ).toBe(before);
  });

  it('signatures.generated.ts matches the live extraction', () => {
    const path = join(apiRoot, 'src/rpc/signatures.generated.ts');
    const before = readFileSync(path, 'utf8');
    run('scripts/generate-signatures.ts');
    const after = readFileSync(path, 'utf8');
    expect(
      after,
      'signatures are stale — run `pnpm --filter @Gezalink/api-server generate:signatures`',
    ).toBe(before);
  });

  it('leaves no uncommitted change in a generated file', () => {
    // Belt and braces: the three assertions above compare content, this one asks git
    // whether anything moved at all — which also catches a hand edit to a generated
    // file that happens to round-trip through its generator.
    const { clean, diff } = gitIsClean([
      'apps/api/openapi.json',
      'apps/api/src/rpc/signatures.generated.ts',
      'packages/api-client/src/generated.ts',
      'packages/api-client/src/contracts.generated.ts',
    ]);
    expect(clean, `generated files differ from the committed copies:\n${diff}`).toBe(true);
  });
});
