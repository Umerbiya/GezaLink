/**
 * The server must load under plain Node, not just under vitest.
 *
 * `pnpm dev` / `start` run `tsx --conditions=react-server`. Node validates a static named
 * import against what the target module visibly exports, and a name that reaches it only
 * through `export *` of a transpiled module is not visible, so the process dies at
 * start-up with "does not provide an export named …". vitest resolves such names fine,
 * which is how S0.3 shipped an apps/api that could not boot with every test green.
 *
 * Loading `routes/v1/contracts.ts` links every `@Gezalink/api/core` import it makes, which
 * is the link that failed. Run in a child process because it has to be real Node.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('apps/api under plain node', () => {
  it('links the contract routes (named imports from @Gezalink/api/core resolve)', () => {
    const out = execFileSync(
      'pnpm',
      [
        'exec', 'tsx', '--conditions=react-server', '-e',
        "import('./src/routes/v1/contracts.ts').then(() => { console.log('LINKED'); process.exit(0); })",
      ],
      {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NODE_ENV: 'test',
          BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? 'node-esm-load-test-secret-32-characters',
        },
      },
    );
    expect(out).toContain('LINKED');
  }, 60_000);
});
