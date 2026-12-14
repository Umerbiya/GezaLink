import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// R4.2 (AUD-013): the cron route runs each job inside `prisma.$transaction(..., { timeout })`, and the job's lock is the transaction's. A job that
// works through the global client and outlives that timeout loses its lock while it keeps running. So every job names its timeout, and a job that can
// run long keeps its own budget under it.
describe('cron job timeouts', () => {
  it('gives every job an explicit timeoutMs, and the route uses it for the transaction', async () => {
    const { CRON_JOB_NAMES, CRON_JOB_TIMEOUTS_MS } = await import('../routes/internal/index.ts');
    expect(Object.keys(CRON_JOB_TIMEOUTS_MS).sort()).toEqual([...CRON_JOB_NAMES].sort());
    for (const job of CRON_JOB_NAMES) {
      expect(Number.isInteger(CRON_JOB_TIMEOUTS_MS[job]), job).toBe(true);
      expect(CRON_JOB_TIMEOUTS_MS[job], job).toBeGreaterThanOrEqual(30_000);
    }
    const source = readFileSync(new URL('../routes/internal/index.ts', import.meta.url), 'utf8');
    expect(source).toContain('timeout: spec.timeoutMs');
    expect(source).not.toMatch(/timeout: \d/);
    // every entry in the registry writes its own timeoutMs (the type already refuses a missing one; this refuses a copy-paste of the wrong job's)
    const body = source.slice(source.indexOf('const CRON_JOBS'), source.indexOf('\n};\n', source.indexOf('const CRON_JOBS')));
    expect((body.match(/^ {4}timeoutMs: /gm) ?? []).length).toBe(CRON_JOB_NAMES.length);
  });

  it('keeps the saved-search run budget under its transaction timeout, with room for the searches in flight', async () => {
    const { CRON_JOB_TIMEOUTS_MS } = await import('../routes/internal/index.ts');
    const { SAVED_SEARCH_BUDGET_MS } = await import('@Gezalink/api/cron/notify-saved-searches');
    const timeout = CRON_JOB_TIMEOUTS_MS['notify-saved-searches'];
    expect(SAVED_SEARCH_BUDGET_MS).toBeLessThan(timeout);
    expect(timeout - SAVED_SEARCH_BUDGET_MS).toBeGreaterThanOrEqual(30_000);
  });
});
