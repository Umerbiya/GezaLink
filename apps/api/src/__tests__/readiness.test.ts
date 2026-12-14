import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { checkReadiness, registerReadyRoute, type Probes } from '../readiness.ts';

const up: Probes = { database: async () => {}, redis: async () => {} };
const never = () => new Promise<void>(() => {});

function app(probes: Probes, timeoutMs = 50) {
  const instance = Fastify({ logger: false });
  const log = { warn: vi.fn(), info: vi.fn() };
  // Fastify's logger is a getter on the instance; a stand-in is enough to read the transitions back.
  Object.defineProperty(instance, 'log', { value: log });
  registerReadyRoute(instance, probes, timeoutMs);
  instance.get('/health', async () => ({ ok: true }));
  return { instance, log };
}

describe('GET /ready', () => {
  it('answers 200 with both dependencies up', async () => {
    const { instance } = app(up);
    const res = await instance.inject('/ready');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ready: true, checks: { database: 'ok', redis: 'ok' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 503 when the database fails, and does not put the reason in the body', async () => {
    const { instance } = app({ ...up, database: async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:6543'); } });
    const res = await instance.inject('/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ ready: false, checks: { database: 'fail', redis: 'ok' } });
    expect(res.body).not.toContain('ECONNREFUSED');
  });

  it('answers 503 when Redis fails', async () => {
    const { instance } = app({ ...up, redis: async () => { throw new Error('boom'); } });
    const res = await instance.inject('/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json().checks).toEqual({ database: 'ok', redis: 'fail' });
  });

  it('counts a probe that never answers as failed once the timeout passes', async () => {
    const { instance } = app({ ...up, database: never });
    const started = Date.now();
    const res = await instance.inject('/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.database).toBe('fail');
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('treats an unconfigured Redis as skipped, not failed', async () => {
    const { instance } = app({ ...up, redis: async () => 'skipped' });
    const res = await instance.inject('/ready');
    expect(res.statusCode).toBe(200);
    expect(res.json().checks.redis).toBe('skipped');
  });

  it('logs the first failure and the recovery only, never a repeat', async () => {
    let down = false;
    const { instance, log } = app({ ...up, database: async () => { if (down) throw new Error('down'); } });
    await instance.inject('/ready');
    await instance.inject('/ready');
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();

    down = true;
    await instance.inject('/ready');
    await instance.inject('/ready');
    await instance.inject('/ready');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toMatchObject({ errors: { database: 'down' } });

    down = false;
    await instance.inject('/ready');
    await instance.inject('/ready');
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('leaves /health as a liveness check that touches no dependency', async () => {
    const database = vi.fn(async () => { throw new Error('down'); });
    const redis = vi.fn(async () => { throw new Error('down'); });
    const { instance } = app({ database, redis });
    const res = await instance.inject('/health');
    expect(res.statusCode).toBe(200);
    expect(database).not.toHaveBeenCalled();
    expect(redis).not.toHaveBeenCalled();
  });
});

describe('checkReadiness', () => {
  it('runs both probes in parallel, so the worst case is one timeout, not two', async () => {
    const started = Date.now();
    const report = await checkReadiness({ database: never, redis: never }, 80);
    expect(report.ready).toBe(false);
    expect(Date.now() - started).toBeLessThan(160);
  });
});
