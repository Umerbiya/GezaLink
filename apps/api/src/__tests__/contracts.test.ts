/**
 * Contract-first routes (v2 decision R7, S0.3), asserted through the real server.
 *
 * Static assertions need no database. The two parity tests at the bottom run the
 * pilot endpoints against Postgres and compare them to the v1 RPC aliases, which
 * is the "keep the old RPC aliases" promise: same rows, same order.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONTRACT_NAMES, contracts } from '@Gezalink/core-sdk/contracts';
import { DomainError, PermissionDeniedError } from '@Gezalink/api/core';

import { RPCS } from '../rpc/registry.ts';
import { errorFor, HANDLERS } from '../routes/v1/contracts.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe('contracts / registration', () => {
  it('has exactly one handler per contract', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual([...CONTRACT_NAMES].sort());
  });

  it('registers every contract under /v1 and tags the route with its name', () => {
    const table = app.printRoutes({ commonPrefix: false });
    for (const name of CONTRACT_NAMES) {
      expect(table, name).toContain(contracts[name].path.split('/').filter(Boolean)[0]);
    }
    const route = app.hasRoute({ method: 'GET', url: '/v1/locations/cities' });
    expect(route).toBe(true);
  });

  it('does not collide with an RPC route (method + path)', () => {
    const rpc = new Set(Object.values(RPCS).map((s) => `${s.method} ${s.path}`));
    for (const name of CONTRACT_NAMES) {
      const c = contracts[name];
      expect(rpc.has(`${c.method} ${c.path}`), `${name} shadows an RPC route`).toBe(false);
    }
  });

  it('keeps the v1 RPC aliases registered', () => {
    expect(RPCS.list_cities.path).toBe('/geography/cities');
    expect(RPCS.list_sub_cities.path).toBe('/geography/sub-cities/active');
  });
});

describe('contracts / request handling (no database)', () => {
  it('rejects an unknown query key with 422 invalid_input before touching the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/locations/cities?city=addis' });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ data: null, error: 'invalid_input' });
  });
});

describe('contracts / error mapping', () => {
  const log = () => {};

  it('passes a DomainError through as its bare code', () => {
    expect(errorFor(new DomainError('slot_taken'), log)).toEqual({
      status: 409,
      body: { data: null, error: 'slot_taken', message: 'slot_taken' },
    });
  });

  it('maps a denied assertCan to 403 forbidden', () => {
    const mapped = errorFor(new PermissionDeniedError('listing.update'), log);
    expect(mapped.status).toBe(403);
    expect(mapped.body.error).toBe('forbidden');
  });

  it('maps a denied assertCan on a suspended account to 403 account_suspended', () => {
    const mapped = errorFor(new PermissionDeniedError('listing.update', undefined, 'account_suspended'), log);
    expect(mapped.status).toBe(403);
    expect(mapped.body.error).toBe('account_suspended');
  });

  it('never forwards the text of an ordinary thrown Error, even one shaped like a code', () => {
    const mapped = errorFor(new Error('offer_too_low'), log);
    expect(mapped.status).toBe(500);
    expect(mapped.body.error).toBe('internal_error');
  });
});

describe.skipIf(!hasDatabase)('contracts / pilot parity with the v1 RPC aliases (database)', () => {
  it('GET /v1/locations/cities returns the same rows as /v1/geography/cities, to a guest', async () => {
    const [contract, rpc] = await Promise.all([
      app.inject({ method: 'GET', url: '/v1/locations/cities' }),
      app.inject({ method: 'GET', url: '/v1/geography/cities' }),
    ]);
    expect(contract.statusCode).toBe(200);
    expect(contract.json().error).toBeNull();
    expect(contract.json().data).toEqual(rpc.json().data);
  });

  it('GET /v1/locations/sub-cities returns the same rows as /v1/geography/sub-cities/active', async () => {
    const [contract, rpc] = await Promise.all([
      app.inject({ method: 'GET', url: '/v1/locations/sub-cities' }),
      app.inject({ method: 'GET', url: '/v1/geography/sub-cities/active' }),
    ]);
    expect(contract.statusCode).toBe(200);
    expect(contract.json().data).toEqual(rpc.json().data);
  });
});
