import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFlags = vi.hoisted(() => vi.fn());
vi.mock('@/lib/flags', () => ({ getFlags }));

import { Flag } from './flag';

beforeEach(() => {
  getFlags.mockResolvedValue({ v2_moderation: true, v2_billing: false });
});

describe('<Flag>', () => {
  it('renders its children when the flag is on', async () => {
    await expect(Flag({ name: 'v2_moderation', children: 'new' })).resolves.toBe('new');
  });

  it('renders the fallback when the flag is off', async () => {
    await expect(Flag({ name: 'v2_billing', children: 'new', fallback: 'old' })).resolves.toBe('old');
  });

  it('renders nothing by default when the flag is off', async () => {
    await expect(Flag({ name: 'v2_billing', children: 'new' })).resolves.toBeNull();
  });

  it('treats a flag the server did not return as off', async () => {
    getFlags.mockResolvedValue({});
    await expect(Flag({ name: 'v2_offers', children: 'new', fallback: 'old' })).resolves.toBe('old');
  });
});
