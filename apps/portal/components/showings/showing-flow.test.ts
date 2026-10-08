import { describe, expect, it } from 'vitest';
import { sortExecutors } from './showing-flow';

const c = (name: string, o: Partial<{ isSelf: boolean; isDefault: boolean; tier: number }>) =>
  ({ profileId: name, name, kind: 'x', tier: o.tier ?? 3, isDefault: !!o.isDefault, fallbackReason: null, isSelf: !!o.isSelf }) as never;

describe('sortExecutors', () => {
  it('puts the booker first, then the default delegate, then by tier', () => {
    const out = sortExecutors([c('cover', { tier: 5 }), c('default', { isDefault: true, tier: 2 }), c('me', { isSelf: true, tier: 1 }), c('city', { tier: 4 })]);
    expect(out.map((x) => x.name)).toEqual(['me', 'default', 'city', 'cover']);
  });
});
