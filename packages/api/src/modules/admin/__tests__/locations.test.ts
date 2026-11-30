import { describe, expect, it, vi } from 'vitest';

import type { Tx } from '../../../core/tx';
import { listCities, listSubCities } from '../service';

/** A `Tx` whose tagged-template `$queryRaw` yields what the SQL function would. */
function txReturning(data: unknown) {
  const $queryRaw = vi.fn(async () => [{ data }]);
  return { tx: { $queryRaw } as unknown as Tx, $queryRaw };
}

describe('admin locations service', () => {
  it('lists cities for a guest (public reference data, actor = null)', async () => {
    const rows = [{ id: '00000000-0000-0000-0000-000000000001', name: 'Addis Ababa' }];
    const { tx, $queryRaw } = txReturning(rows);

    await expect(listCities(tx, null, {})).resolves.toEqual(rows);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('lists sub-cities with their city', async () => {
    const rows = [{ id: 'a', name: 'Bole', city_id: 'b', city_name: 'Addis Ababa' }];
    const { tx } = txReturning(rows);

    await expect(listSubCities(tx, null, {})).resolves.toEqual(rows);
  });

  it('returns an empty list rather than throwing when the function returns no row', async () => {
    const tx = { $queryRaw: vi.fn(async () => []) } as unknown as Tx;
    await expect(listCities(tx, null, {})).resolves.toEqual([]);
  });
});
