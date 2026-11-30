import { describe, expect, it } from 'vitest';

import { contracts, CONTRACT_NAMES, defineEndpoint, UNIVERSAL_ERRORS, z } from './index';

const base = { method: 'GET', path: '/things', auth: 'public', input: z.object({}), output: z.array(z.string()), errors: [] } as const;

describe('defineEndpoint', () => {
  it('derives path params and where the rest of the input travels', () => {
    const get = defineEndpoint({ ...base, path: '/things/:id', input: z.object({ id: z.guid(), q: z.string().optional() }) });
    expect(get.pathParams).toEqual(['id']);
    expect(get.source).toBe('query');

    const post = defineEndpoint({ ...base, method: 'POST', auth: 'required', input: z.object({ name: z.string() }) });
    expect(post.source).toBe('body');
    expect(post.pathParams).toEqual([]);
  });

  it('makes the input strict, so an unknown key is rejected rather than ignored', () => {
    const e = defineEndpoint({ ...base, input: z.object({ a: z.string() }) });
    expect(e.input.safeParse({ a: 'x', extra: 1 }).success).toBe(false);
    expect(e.input.safeParse({ a: 'x' }).success).toBe(true);
  });

  it('rejects a path param that is not an input key', () => {
    expect(() => defineEndpoint({ ...base, path: '/things/:id' })).toThrow(/not a key of input/);
  });

  it('rejects malformed paths', () => {
    expect(() => defineEndpoint({ ...base, path: 'things' })).toThrow(/start with/);
    expect(() => defineEndpoint({ ...base, path: '/Things' })).toThrow(/lowercase/);
    expect(() => defineEndpoint({ ...base, path: '/things?x=1' })).toThrow();
  });

  it('requires stable snake_case error codes and refuses the universal ones', () => {
    expect(() => defineEndpoint({ ...base, errors: ['SlotTaken'] })).toThrow(/snake_case/);
    for (const code of UNIVERSAL_ERRORS) {
      expect(() => defineEndpoint({ ...base, errors: [code] })).toThrow(/universal/);
    }
    expect(defineEndpoint({ ...base, errors: ['slot_taken'] }).errors).toEqual(['slot_taken']);
  });

  it('only lets GET be public', () => {
    expect(() => defineEndpoint({ ...base, method: 'POST' })).toThrow(/only GET/);
  });
});

describe('contract registry', () => {
  it('keys are `<module>.<name>` and every contract has a unique method + path', () => {
    const seen = new Set<string>();
    for (const name of CONTRACT_NAMES) {
      expect(name).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      const c = contracts[name];
      const key = `${c.method} ${c.path}`;
      expect(seen.has(key), `duplicate ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it('pilot: locations.listCities / listSubCities are public GETs under /locations', () => {
    expect(contracts['locations.listCities']).toMatchObject({ method: 'GET', path: '/locations/cities', auth: 'public' });
    expect(contracts['locations.listSubCities']).toMatchObject({ method: 'GET', path: '/locations/sub-cities', auth: 'public' });
  });

  it('pilot outputs accept the v1 RPC payloads and reject a wrong shape', () => {
    // A seeded, non-RFC id must still validate (z.guid, not z.uuid).
    const id = '00000000-0000-0000-0000-000000000001';
    expect(contracts['locations.listCities'].output.safeParse([{ id, name: 'Addis Ababa' }]).success).toBe(true);
    expect(
      contracts['locations.listSubCities'].output.safeParse([{ id, name: 'Bole', city_id: id, city_name: 'Addis Ababa' }]).success,
    ).toBe(true);
    expect(contracts['locations.listCities'].output.safeParse([{ id, nom: 'x' }]).success).toBe(false);
  });
});
