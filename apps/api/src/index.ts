/**
 * Entry point: listen, then shut down cleanly.
 *
 * Graceful shutdown matters more here than it looks. The RPC bridge runs every
 * call inside a transaction (`SET LOCAL ROLE` + `request.jwt.claims` only hold for
 * the transaction's life — that is the whole point). Killing the process
 * mid-request aborts those transactions, which is safe, but killing it *without*
 * draining means a deploy can abort a `close_broker_deal` between creating the
 * payout row and writing the ledger entries. `app.close()` waits for in-flight
 * requests first.
 *
 * `SIGTERM` is what Docker sends; `SIGINT` is Ctrl-C in dev. Both drain.
 */

import { closeRedis } from '@Gezalink/api/redis';
import { prisma } from '@Gezalink/database';

import { loadEnv } from './env.ts';
import { build } from './server.ts';

const env = loadEnv();
const app = build(env);

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received; draining`);
  try {
    await app.close();
    await closeRedis();
    await prisma.$disconnect();
    app.log.info('shutdown complete');
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown(signal));
}

/**
 * An unhandled rejection leaves the process in an unknown state. Node's default
 * is to crash, which is correct — but without this handler the reason is lost, and
 * "the API restarted" with no stack is the least debuggable failure there is.
 */
process.on('unhandledRejection', (reason) => {
  app.log.fatal({ err: reason }, 'unhandled rejection; exiting');
  process.exit(1);
});

try {
  await app.listen({ port: env.port, host: env.host });
} catch (error) {
  app.log.fatal({ err: error }, 'failed to listen');
  process.exit(1);
}
