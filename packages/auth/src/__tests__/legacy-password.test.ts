import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The single most consequential behaviour in Phase 2: **22 of the 23 live users
 * carry a Supabase `bcrypt-$2a` hash at cost 10**
 * (`infra/postgres/extracted/auth-inventory.txt`), and Better Auth hashes with
 * scrypt. If verification does not accept bcrypt, every one of those accounts —
 * the `super_admin` included — is locked out at cutover.
 *
 * `@Gezalink/database` is mocked rather than hitting a real pooled connection —
 * that also lets the upgrade be asserted precisely: what matters is not just that
 * bcrypt verifies, but that the row is rewritten with a scrypt hash scoped to the
 * exact legacy hash that was verified.
 */
const updateMany = vi.fn();
vi.mock('@Gezalink/database', () => ({
  prisma: { ba_account: { updateMany: (...args: unknown[]) => updateMany(...args) } },
}));

const { hashCurrent, isBcryptHash, verifyLegacyOrCurrent } = await import('../legacy-password');

// bcrypt of the string "password" at $2a cost 10 — the exact format
// auth-inventory.txt records for all 22 live hashes. Generated with bcryptjs for
// this test; not a hash from this project and not a remembered "well-known
// vector" (the first candidate used here turned out to verify nothing at all).
const BCRYPT_PASSWORD = '$2a$10$o2rc9sW3dXuyomrTXPHrxubmQI0PPEmoOyMReqbmByde9RO9Cu0Qe';

describe('isBcryptHash', () => {
  it('recognises every variant GoTrue could have written', () => {
    expect(isBcryptHash('$2a$10$abcdefghijklmnopqrstuv')).toBe(true);
    expect(isBcryptHash('$2b$12$abcdefghijklmnopqrstuv')).toBe(true);
    expect(isBcryptHash('$2y$10$abcdefghijklmnopqrstuv')).toBe(true);
  });

  it('does not mistake a scrypt hash for bcrypt', async () => {
    expect(isBcryptHash(await hashCurrent('whatever'))).toBe(false);
  });
});

/**
 * The rehash is deliberately fire-and-forget (it must never delay or fail a
 * sign-in), and it awaits a scrypt hash internally — which takes ~100-200ms. A
 * `setImmediate` drain is therefore NOT enough: the pending upgrade from one test
 * lands during the next one, after `beforeEach` has reset the spy, and shows up as
 * a phantom call. These two helpers make the wait explicit instead.
 */
const settled = async (expectedCalls: number, timeoutMs = 3000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (updateMany.mock.calls.length < expectedCalls && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
/** For the negative cases: long enough that an upgrade WOULD have landed. */
const quiesced = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600));

describe('verifyLegacyOrCurrent', () => {
  beforeEach(async () => {
    // Drain anything still in flight from the previous test BEFORE resetting, so a
    // late call cannot be attributed to this one.
    await quiesced();
    updateMany.mockReset();
    updateMany.mockResolvedValue({ count: 1 });
  });

  it('accepts a Supabase bcrypt password — the no-forced-reset guarantee', async () => {
    expect(await verifyLegacyOrCurrent({ hash: BCRYPT_PASSWORD, password: 'password' })).toBe(true);
  });

  it('rejects a wrong password against a bcrypt hash', async () => {
    expect(await verifyLegacyOrCurrent({ hash: BCRYPT_PASSWORD, password: 'Password' })).toBe(false);
  });

  it('upgrades a verified bcrypt hash to scrypt, scoped to that exact hash', async () => {
    await verifyLegacyOrCurrent({ hash: BCRYPT_PASSWORD, password: 'password' });
    await settled(1);

    expect(updateMany).toHaveBeenCalledTimes(1);
    const arg = updateMany.mock.calls[0][0] as {
      where: { password: string };
      data: { password: string };
    };
    // Scoped by the legacy hash itself: bcrypt's per-user salt makes it a unique
    // key for the one credential row that was just verified.
    expect(arg.where.password).toBe(BCRYPT_PASSWORD);
    expect(arg.data.password).not.toBe(BCRYPT_PASSWORD);
    expect(isBcryptHash(arg.data.password)).toBe(false);
    // And the replacement must actually verify the same password.
    expect(await verifyLegacyOrCurrent({ hash: arg.data.password, password: 'password' })).toBe(true);
  });

  it('does not upgrade after a FAILED bcrypt verification', async () => {
    await verifyLegacyOrCurrent({ hash: BCRYPT_PASSWORD, password: 'wrong' });
    await quiesced();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a failed upgrade still returns true — a DB hiccup must not fail a correct password', async () => {
    updateMany.mockRejectedValue(new Error('connection reset'));
    expect(await verifyLegacyOrCurrent({ hash: BCRYPT_PASSWORD, password: 'password' })).toBe(true);
    await settled(1);
  });

  it('verifies a current scrypt hash without touching the database', async () => {
    const hash = await hashCurrent('s3cret-passphrase');
    expect(await verifyLegacyOrCurrent({ hash, password: 's3cret-passphrase' })).toBe(true);
    expect(await verifyLegacyOrCurrent({ hash, password: 'nope' })).toBe(false);
    await quiesced();
    expect(updateMany).not.toHaveBeenCalled();
  });
});
