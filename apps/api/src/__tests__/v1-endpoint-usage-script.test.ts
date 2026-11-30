/**
 * `infra/scripts/v1-endpoint-usage.sh` (v2 S0.6): counts per route per app version from the `endpoint_called`
 * log lines. Fed a fixed log so the weighting (1 / sample_rate), the window and the filters are pinned.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../../../../infra/scripts/v1-endpoint-usage.sh');
const hasJq = spawnSync('jq', ['--version']).status === 0;

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const DAY = 86_400_000;
const ev = (o: Record<string, unknown>) =>
  JSON.stringify({ level: 30, time: NOW - 1000, event: 'endpoint_called', status: 200, sample_rate: 1, ...o });

const LOG = [
  ev({ route: '/v1/rpc/get_listing', kind: 'rpc', app: 'marketplace', app_version: '1.1.0', sample_rate: 0.25 }),
  ev({ route: '/v1/rpc/get_listing', kind: 'rpc', app: 'marketplace', app_version: '1.1.0', sample_rate: 0.25, status: 500 }),
  ev({ route: '/v1/rpc/get_listing', kind: 'rpc', app: 'unknown', app_version: 'unknown' }),
  ev({ route: '/v1/rpc/list_broker_deals', kind: 'rpc', app: 'partner', app_version: '0.9.0' }),
  ev({ route: '/v1/locations/cities', kind: 'contract', app: 'marketplace', app_version: '1.2.0' }),
  ev({ route: '/v1/rpc/too_old', kind: 'rpc', app: 'partner', app_version: '0.1.0', time: NOW - 9 * DAY }),
  'not json at all',
  JSON.stringify({ level: 30, time: NOW, msg: 'request completed' }),
].join('\n');

function run(args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'usage-'));
  const file = join(dir, 'api.log');
  writeFileSync(file, LOG);
  return execFileSync(SCRIPT, [...args, file], { env: { ...process.env, USAGE_NOW_MS: String(NOW) }, encoding: 'utf8' });
}

const rows = (args: string[]) =>
  run(['--json', ...args])
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { route: string; app: string; app_version: string; calls: number; lines: number; errors: number });

describe.skipIf(!hasJq)('v1-endpoint-usage.sh', () => {
  it('weights each sampled line by 1/sample_rate and keeps the raw line count', () => {
    const r = rows([]).find((x) => x.route === '/v1/rpc/get_listing' && x.app_version === '1.1.0')!;
    expect(r).toMatchObject({ calls: 8, lines: 2, errors: 4 });
  });

  it('groups by route and app version, and shows an unversioned build as unknown', () => {
    const keys = rows([]).map((x) => `${x.route}|${x.app}|${x.app_version}`);
    expect(keys).toEqual([
      '/v1/locations/cities|marketplace|1.2.0',
      '/v1/rpc/get_listing|marketplace|1.1.0',
      '/v1/rpc/get_listing|unknown|unknown',
      '/v1/rpc/list_broker_deals|partner|0.9.0',
    ]);
  });

  it('honours the window: the 9-day-old line only appears with --days 14', () => {
    expect(rows([]).some((x) => x.route === '/v1/rpc/too_old')).toBe(false);
    expect(rows(['--days', '14']).some((x) => x.route === '/v1/rpc/too_old')).toBe(true);
  });

  it('filters by kind, app and route substring', () => {
    expect(new Set(rows(['--kind', 'contract']).map((x) => x.route))).toEqual(new Set(['/v1/locations/cities']));
    expect(new Set(rows(['--app', 'partner']).map((x) => x.route))).toEqual(new Set(['/v1/rpc/list_broker_deals']));
    expect(new Set(rows(['--route-like', 'get_listing']).map((x) => x.route))).toEqual(new Set(['/v1/rpc/get_listing']));
  });

  it('prints a table with a per-version rollup by default', () => {
    const out = run([]);
    expect(out).toContain('ROUTE');
    expect(out).toContain('per app version');
  });

  it('rejects a bad --kind with exit 2', () => {
    const res = spawnSync(SCRIPT, ['--kind', 'nope'], { encoding: 'utf8' });
    expect(res.status).toBe(2);
  });
});
