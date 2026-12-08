/**
 * S7.1 matrix coverage: `location.manage` through the real geography actions, not only the matrix cell.
 *
 * The coverage report (`scripts/matrix-coverage.ts`) found this key with unit cases only. The actions call `authorizeFor('location.manage')`
 * before they touch the database; this suite proves a refused actor never reaches Prisma and an allowed one does.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const authorizeFor = vi.fn();
vi.mock('../domain/authorize', () => ({ authorizeFor: (...a: unknown[]) => authorizeFor(...a) }));
vi.mock('../write-guard', () => ({ blockedWriteError: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('../profile', () => ({ getMyProfile: async () => ({ data: null, error: null }) }));
vi.mock('../logger', () => ({ logger: { error: () => undefined, info: () => undefined, warn: () => undefined } }));

const prisma = {
  city: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({ id: 'c1', name: 'Adama' })) },
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
    fn({
      city: { create: vi.fn(async () => ({ id: 'c1', name: 'Adama' })), findUniqueOrThrow: vi.fn(async () => ({ id: 'c1' })), update: vi.fn(async () => ({ id: 'c1' })) },
      auditLog: { create: vi.fn(async () => ({})) },
    }),
  ),
};
vi.mock('@Gezalink/database', () => ({ prisma, default: prisma }));

const { createCity, setCityActive } = await import('../geography');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('location.manage on the geography actions', () => {
  it('asks location.manage, and a refused actor never reaches the database', async () => {
    authorizeFor.mockResolvedValue({ data: null, error: { code: 'FORBIDDEN', message: 'forbidden' } });
    const created = await createCity({ name: 'Adama' } as never);
    expect(created.error).not.toBeNull();
    const toggled = await setCityActive('c1', false);
    expect(toggled.error).not.toBeNull();
    expect(authorizeFor).toHaveBeenCalledWith('location.manage');
    expect(prisma.city.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('an allowed actor (Admin) writes', async () => {
    authorizeFor.mockResolvedValue({ data: { id: 'admin-1', role: 'admin', status: 'active' }, error: null });
    const toggled = await setCityActive('c1', false);
    expect(toggled.error).toBeNull();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
