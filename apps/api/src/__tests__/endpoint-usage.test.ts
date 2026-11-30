/**
 * `endpoint_called` (v2 S0.6). The real server is built with a log stream, so what is asserted is the line a
 * log shipper would see: the route pattern, the app version the client sent, the sampling weight, and that
 * hostile or missing header values cannot become unbounded labels.
 */
import { Writable } from 'node:stream';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

vi.mock('../context.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context.ts')>();
  return {
    ...actual,
    resolveIdentity: async (req: { headers: Record<string, string | string[] | undefined> }) => {
      const id = req.headers['x-test-user'];
      return typeof id === 'string' ? { id, email: null, phone: null } : null;
    },
  };
});

type Line = Record<string, unknown>;

function sink() {
  const lines: Line[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      for (const raw of String(chunk).split('\n')) if (raw.trim()) lines.push(JSON.parse(raw));
      cb();
    },
  });
  return { stream, called: () => lines.filter((l) => l.event === 'endpoint_called') };
}

let loadEnv: typeof import('../env.ts').loadEnv;
let build: typeof import('../server.ts').build;
let usage: typeof import('../observability/endpoint-usage.ts');

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  ({ loadEnv } = await import('../env.ts'));
  ({ build } = await import('../server.ts'));
  usage = await import('../observability/endpoint-usage.ts');
});

afterEach(() => {
  delete process.env.ENDPOINT_CALLED_SAMPLE_RATE;
});

describe('endpoint_called on the real server', () => {
  it('logs the route, the app version and the sample weight for a v1 call', async () => {
    const { stream, called } = sink();
    const app = build({ ...loadEnv(), logLevel: 'info', endpointSampleRate: 1 }, { logStream: stream });
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/config/min-version?app=marketplace',
      headers: { 'x-app-version': '2.4.1', 'x-app-name': 'marketplace', 'x-app-platform': 'android', 'x-test-user': 'u1' },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(called()).toHaveLength(1);
    expect(called()[0]).toMatchObject({
      event: 'endpoint_called',
      route: '/v1/config/min-version',
      kind: 'direct',
      method: 'GET',
      status: 200,
      app: 'marketplace',
      app_version: '2.4.1',
      platform: 'android',
      authed: true,
      sample_rate: 1,
    });
    // the query string never reaches the label
    expect(JSON.stringify(called()[0])).not.toContain('app=marketplace');
  });

  it('records a build that sends no version as `unknown`, and a hostile one as `invalid`', async () => {
    const { stream, called } = sink();
    const app = build({ ...loadEnv(), logLevel: 'info', endpointSampleRate: 1 }, { logStream: stream });
    await app.ready();

    await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' });
    await app.inject({
      method: 'GET',
      url: '/v1/config/min-version?app=marketplace',
      headers: { 'x-app-version': '1.0"}\n{"event":"forged"' },
    });
    await app.close();

    expect(called().map((l) => l.app_version)).toEqual(['unknown', 'invalid']);
    expect(called().every((l) => l.authed === false)).toBe(true);
  });

  it('does not log requests that matched no route, or are outside /v1', async () => {
    const { stream, called } = sink();
    const app = build({ ...loadEnv(), logLevel: 'info', endpointSampleRate: 1 }, { logStream: stream });
    await app.ready();

    expect((await app.inject({ method: 'GET', url: '/v1/rpc/no_such_function_xyz' })).statusCode).toBe(404);
    await app.inject({ method: 'GET', url: '/health' });
    await app.close();

    expect(called()).toEqual([]);
  });

  it('is off at rate 0', async () => {
    const { stream, called } = sink();
    const app = build({ ...loadEnv(), logLevel: 'info', endpointSampleRate: 0 }, { logStream: stream });
    await app.ready();
    await app.inject({ method: 'GET', url: '/v1/config/min-version?app=marketplace' });
    await app.close();
    expect(called()).toEqual([]);
  });
});

describe('sampling', () => {
  async function run(rate: number, rolls: number[]) {
    const { stream, called } = sink();
    const app = Fastify({ logger: { level: 'info', stream } });
    const queue = [...rolls];
    usage.registerEndpointUsage(app, { sampleRate: rate, random: () => queue.shift()! });
    app.get('/v1/ping', async () => ({ ok: true }));
    await app.ready();
    for (let i = 0; i < rolls.length; i++) await app.inject({ method: 'GET', url: '/v1/ping' });
    await app.close();
    return called();
  }

  it('keeps a request when the roll is under the rate and tags every line with the weight', async () => {
    const lines = await run(0.25, [0.1, 0.9, 0.24, 0.25]);
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.sample_rate === 0.25)).toBe(true);
  });

  it('at rate 1 keeps every request', async () => {
    const lines = await run(1, [0.99, 0.99]);
    expect(lines).toHaveLength(2);
  });
});

describe('env parsing', () => {
  it('parseSampleRate takes 0..1 and falls back on anything else', () => {
    expect(usage.parseSampleRate('0.5', 1)).toBe(0.5);
    expect(usage.parseSampleRate('0', 1)).toBe(0);
    expect(usage.parseSampleRate(undefined, 0.25)).toBe(0.25);
    expect(usage.parseSampleRate('', 0.25)).toBe(0.25);
    expect(usage.parseSampleRate('2', 0.25)).toBe(0.25);
    expect(usage.parseSampleRate('-1', 0.25)).toBe(0.25);
    expect(usage.parseSampleRate('abc', 0.25)).toBe(0.25);
  });

  it('loadEnv defaults to every call outside production', () => {
    expect(loadEnv().endpointSampleRate).toBe(1);
    process.env.ENDPOINT_CALLED_SAMPLE_RATE = '0.1';
    expect(loadEnv().endpointSampleRate).toBe(0.1);
  });
});
