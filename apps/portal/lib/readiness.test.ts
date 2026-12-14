import { describe, expect, it, vi } from 'vitest';

import { createReadyHandler, type Probes } from './readiness';

const up: Probes = { database: async () => {}, redis: async () => {} };
const never = () => new Promise<void>(() => {});
const logger = () => ({ warn: vi.fn(), info: vi.fn() });

describe('GET /api/ready', () => {
  it('answers 200 with both dependencies up', async () => {
    const res = await createReadyHandler(up, logger())();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ready: true, checks: { database: 'ok', redis: 'ok' } });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 503 when the database fails, without the reason in the body', async () => {
    const res = await createReadyHandler({ ...up, database: async () => { throw new Error('ECONNREFUSED 10.0.0.5'); } }, logger())();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ready: false, checks: { database: 'fail', redis: 'ok' } });
  });

  it('answers 503 when Redis fails', async () => {
    const res = await createReadyHandler({ ...up, redis: async () => { throw new Error('boom'); } }, logger())();
    expect(res.status).toBe(503);
    expect((await res.json()).checks).toEqual({ database: 'ok', redis: 'fail' });
  });

  it('fails a probe that never answers once the timeout passes', async () => {
    const res = await createReadyHandler({ ...up, database: never }, logger(), 50)();
    expect(res.status).toBe(503);
    expect((await res.json()).checks.database).toBe('fail');
  });

  it('treats an unconfigured Redis as skipped', async () => {
    const res = await createReadyHandler({ ...up, redis: async () => 'skipped' }, logger())();
    expect(res.status).toBe(200);
    expect((await res.json()).checks.redis).toBe('skipped');
  });

  it('logs the first failure and the recovery only', async () => {
    let down = false;
    const log = logger();
    const handler = createReadyHandler({ ...up, database: async () => { if (down) throw new Error('down'); } }, log);
    await handler();
    down = true;
    await handler();
    await handler();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![1]).toMatchObject({ errors: { database: 'down' } });
    down = false;
    await handler();
    await handler();
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});
