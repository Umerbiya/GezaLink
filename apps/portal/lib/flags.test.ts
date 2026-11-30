import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as { id: string; email: string | null } | null,
  evaluateFlags: vi.fn(),
  flagActorFor: vi.fn(),
  withUser: vi.fn(),
  connection: vi.fn(async () => {}),
}));

vi.mock('server-only', () => ({}));
vi.mock('react', () => ({ cache: <T>(fn: T) => fn }));
vi.mock('next/server', () => ({ connection: m.connection }));
vi.mock('@Gezalink/api/auth', () => ({ getServerSession: async () => ({ data: { user: m.user }, error: null }) }));
vi.mock('@Gezalink/api/modules/admin', () => ({ evaluateFlags: m.evaluateFlags, flagActorFor: m.flagActorFor }));
vi.mock('@Gezalink/api/rpc-core', () => ({ withUser: m.withUser }));

import { getFlags, isFlagEnabled } from './flags';

const TX = { tx: true };

beforeEach(() => {
  vi.clearAllMocks();
  m.user = null;
  m.evaluateFlags.mockResolvedValue({ v2_moderation: true, v2_billing: false });
  m.flagActorFor.mockResolvedValue({ id: 'u1', role: 'advisor' });
  m.withUser.mockImplementation(async (_identity: unknown, fn: (tx: unknown) => unknown) => fn(TX));
});

describe('getFlags', () => {
  it('opts the render into request time before reading anything', async () => {
    await getFlags();
    expect(m.connection).toHaveBeenCalledTimes(1);
  });

  it('a guest is evaluated with no actor and no transaction', async () => {
    await expect(getFlags()).resolves.toEqual({ v2_moderation: true, v2_billing: false });
    expect(m.evaluateFlags).toHaveBeenCalledWith(null);
    expect(m.withUser).not.toHaveBeenCalled();
  });

  it('a signed-in user is evaluated as their actor, inside a transaction for that user', async () => {
    m.user = { id: 'u1', email: 'a@b.test' };
    await getFlags();

    expect(m.withUser).toHaveBeenCalledWith({ id: 'u1', email: 'a@b.test' }, expect.any(Function));
    expect(m.flagActorFor).toHaveBeenCalledWith(TX, 'u1');
    expect(m.evaluateFlags).toHaveBeenCalledWith({ id: 'u1', role: 'advisor' }, TX);
  });
});

describe('isFlagEnabled', () => {
  it('is true only for a flag that is on, false for off and unknown', async () => {
    await expect(isFlagEnabled('v2_moderation')).resolves.toBe(true);
    await expect(isFlagEnabled('v2_billing')).resolves.toBe(false);
    await expect(isFlagEnabled('nope')).resolves.toBe(false);
  });
});
