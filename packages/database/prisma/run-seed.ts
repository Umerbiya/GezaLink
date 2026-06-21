import { config } from 'dotenv';
import { resolve } from 'path';

// Load root .env FIRST — before any import that reads process.env
config({ path: resolve(process.cwd(), '../../.env') });

// For seeding we need a standard (non-pgBouncer) connection.
// The DIRECT_URL uses session-mode pooler (port 5432) which supports
// DDL and multi-statement transactions that pgBouncer blocks.
if (process.env.DIRECT_URL) {
  process.env.DATABASE_URL = process.env.DIRECT_URL;
}

console.log('[seed] DATABASE_URL:', process.env.DATABASE_URL?.split('@')[1] ?? '(not set)');

async function run() {
  const { main } = await import('./seed');
  const { default: prisma } = await import('../src/client');

  try {
    await main();
  } catch (e) {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
    process.exit(0);
  }
}

run();
