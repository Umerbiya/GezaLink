/**
 * dec-23 5.3: the "billed to" details over HTTP, for the app. The service is S4.7's (`getBillingDetails` / `saveBillingDetails`, the one the
 * web's invoices page calls), so what is tested here is the contract: a guest is turned away, a member reads and writes only their own
 * row (there is no id to ask for another's), the refusals are the bare codes the app has copy for, and a suspended member cannot write.
 *
 * The identity hook is replaced by one that reads `x-test-user` (as `identity-contracts.test.ts` does).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { contracts } from '@Gezalink/core-sdk/contracts';
import { prisma } from '@Gezalink/database';

vi.mock('../context.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../context.ts')>();
  return {
    ...original,
    resolveIdentity: async (req: { headers: Record<string, string | string[] | undefined> }) => {
      const id = req.headers['x-test-user'];
      return typeof id === 'string' ? { id, email: null, phone: null, session_created_at: null } : null;
    },
  };
});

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

const call = async (as: string | null, method: 'GET' | 'PUT', payload?: object) => {
  const res = await app.inject({ method, url: '/v1/me/billing-details', headers: as ? { 'x-test-user': as } : {}, payload });
  return { status: res.statusCode, body: res.json() as { data: any; error: string | null } };
};

describe('billing details contracts (no database)', () => {
  it('are one address, read and replaced, signed in only', async () => {
    expect([contracts['billing.getBillingDetails'].method, contracts['billing.getBillingDetails'].path]).toEqual(['GET', '/me/billing-details']);
    expect([contracts['billing.saveBillingDetails'].method, contracts['billing.saveBillingDetails'].path]).toEqual(['PUT', '/me/billing-details']);
    expect((await call(null, 'GET')).status).toBe(401);
    expect((await call(null, 'PUT', {})).status).toBe(401);
  });
});

describe.skipIf(!hasDatabase)('billing details over HTTP (database)', () => {
  const made: string[] = [];
  let member: string;
  let stranger: string;
  let suspended: string;

  beforeAll(async () => {
    const mk = async (status: 'active' | 'suspended' = 'active') => {
      const p = await prisma.profile.create({ data: { id: crypto.randomUUID(), full_name: 'HTTP buyer', role: 'user', status } });
      made.push(p.id);
      return p.id;
    };
    member = await mk();
    stranger = await mk();
    suspended = await mk('suspended');
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM public.billing_details WHERE profile_id = ANY(${made}::uuid[])`;
    await prisma.auditLog.deleteMany({ where: { OR: [{ actor_id: { in: made } }, { entity_id: { in: made } }] } });
    await prisma.profile.deleteMany({ where: { id: { in: made } } });
  });

  const EMPTY = { legal_name: null, tin: null, address: null };

  it('starts empty, saves trimmed values, and each member sees only their own', async () => {
    expect((await call(member, 'GET')).body.data).toEqual(EMPTY);
    const saved = await call(member, 'PUT', { legal_name: ' Abebe Trading PLC ', tin: '0012345678', address: 'Bole, Addis Ababa' });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({ legal_name: 'Abebe Trading PLC', tin: '0012345678', address: 'Bole, Addis Ababa' });
    expect((await call(member, 'GET')).body.data).toEqual(saved.body.data);
    expect((await call(stranger, 'GET')).body.data).toEqual(EMPTY);
  });

  it('answers the codes the app has copy for', async () => {
    expect((await call(member, 'PUT', { tin: 'no' })).body.error).toBe('invalid_tin');
    expect((await call(member, 'PUT', { legal_name: 'x'.repeat(161) })).body.error).toBe('invalid_billing_name');
    expect((await call(member, 'PUT', { address: 'x'.repeat(301) })).body.error).toBe('invalid_address');
    // nobody else's row can be named
    expect((await call(member, 'PUT', { profile_id: stranger, legal_name: 'Mine now' })).body.error).toBe('invalid_input');
    expect((await call(suspended, 'PUT', { legal_name: 'Any' })).body.error).toBe('account_suspended');
    expect((await call(suspended, 'GET')).status).toBe(200);
  });
});
