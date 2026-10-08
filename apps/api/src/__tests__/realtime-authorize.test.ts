/**
 * `authorizeTopics` — migration plan §16 risk 6:
 *
 * > **SSE topic authorization** — a new surface replacing RLS-filtered
 * > realtime | High | Medium | Server-side `authorizeTopics`; deny-by-default;
 * > test cross-user subscription attempts
 *
 * The self-topic cases (`notifications:<id>`, `requirements:<id>`) need no database —
 * they are a string comparison against `identity.id`, which is exactly why a
 * cross-user attempt can be asserted here without a fixture. `verifications:all`
 * does need a role lookup, so that half is gated on `DATABASE_URL` like the rest
 * of the suite.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { authorizeTopics } from '../realtime/authorize.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describe('authorizeTopics / deny-by-default', () => {
  it('a guest (null identity) is authorized for nothing', async () => {
    const allowed = await authorizeTopics(null, ['notifications:me', 'verifications:all', 'requirements:me']);
    expect(allowed).toEqual([]);
  });

  it('an unrecognised topic is dropped, not passed through', async () => {
    const id = randomUUID();
    const allowed = await authorizeTopics({ id }, [`weird_topic:${id}`]);
    expect(allowed).toEqual([]);
  });

  it('a caller may subscribe to their own notifications and requirements topics', async () => {
    const id = randomUUID();
    const allowed = await authorizeTopics({ id }, [`notifications:${id}`, `requirements:${id}`]);
    expect(allowed.sort()).toEqual([`requirements:${id}`, `notifications:${id}`].sort());
  });

  it('a caller cannot subscribe to another user\'s notifications topic', async () => {
    const me = randomUUID();
    const someoneElse = randomUUID();
    const allowed = await authorizeTopics({ id: me }, [`notifications:${someoneElse}`]);
    expect(allowed).toEqual([]);
  });

  it('a caller cannot subscribe to another advisor\'s requirements topic', async () => {
    const me = randomUUID();
    const someoneElse = randomUUID();
    const allowed = await authorizeTopics({ id: me }, [`requirements:${someoneElse}`]);
    expect(allowed).toEqual([]);
  });

  it('one bad topic in a list does not poison the good ones', async () => {
    const me = randomUUID();
    const someoneElse = randomUUID();
    const allowed = await authorizeTopics({ id: me }, [
      `notifications:${someoneElse}`,
      `notifications:${me}`,
    ]);
    expect(allowed).toEqual([`notifications:${me}`]);
  });
});

describeDb('authorizeTopics / verifications:all (needs DATABASE_URL)', () => {
  const financeId = randomUUID();
  const tenantId = randomUUID();

  beforeAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.$executeRawUnsafe(
        `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, $2, 'city_finance')
           ON CONFLICT (id) DO UPDATE SET role = 'city_finance'`,
        financeId,
        'phase5-fixture-finance',
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, $2, 'tenant')
           ON CONFLICT (id) DO UPDATE SET role = 'tenant'`,
        tenantId,
        'phase5-fixture-tenant',
      );
    });
  });

  afterAll(async () => {
    const { prisma } = await import('@Gezalink/database');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE service_role`);
      await tx.$executeRawUnsafe(`DELETE FROM public.profiles WHERE id = ANY($1::uuid[])`, [
        financeId,
        tenantId,
      ]);
    });
  });

  it('a city_finance profile may subscribe to verifications:all', async () => {
    const allowed = await authorizeTopics({ id: financeId }, ['verifications:all']);
    expect(allowed).toEqual(['verifications:all']);
  });

  it('a non-finance profile may not', async () => {
    const allowed = await authorizeTopics({ id: tenantId }, ['verifications:all']);
    expect(allowed).toEqual([]);
  });
});
