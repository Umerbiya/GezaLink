import { describe, expect, it } from 'vitest';
import { OFFER_QUEUE_FILTERS } from '@Gezalink/api/domain/offers';

import { OFFERS_VIEWS, OPEN_VIEW, OPEN_VIEW_FILTERS, QUEUE_FILTERS, offersQuery, parseOffersParams } from './offers-queue-meta';

const ID = '3f0c1f6e-9a4b-4d7e-8f21-0c5b7d9e1a22';

describe('offers queue params', () => {
  it('restates the domain filters exactly', () => {
    expect([...QUEUE_FILTERS]).toEqual([...OFFER_QUEUE_FILTERS]);
  });

  it('the default "open" view is every filter except closed', () => {
    expect([...OPEN_VIEW_FILTERS].sort()).toEqual(OFFER_QUEUE_FILTERS.filter((f) => f !== 'closed').sort());
  });

  it('defaults to open and ignores unknown views', () => {
    expect(parseOffersParams({}).view).toBe(OPEN_VIEW);
    expect(parseOffersParams({ view: 'nonsense' }).view).toBe(OPEN_VIEW);
    expect(parseOffersParams({ view: 'ghost' }).view).toBe('ghost');
  });

  it('honours a narrower allowed list (intake sees only ghosts)', () => {
    expect(parseOffersParams({ view: 'closed' }, ['ghost']).view).toBe('ghost');
    expect(parseOffersParams({}, ['ghost']).view).toBe('ghost');
  });

  it('drops malformed ids rather than passing them to a uuid column', () => {
    const p = parseOffersParams({ city: 'x', subCity: ID, advisor: "1' OR '1'='1" });
    expect(p).toMatchObject({ cityId: null, subCityId: ID, advisorId: null });
  });

  it('round-trips, and the default view is a clean URL', () => {
    expect(offersQuery({ view: 'open' })).toBe('');
    const q = offersQuery({ view: 'ghost', advisorId: ID });
    expect(parseOffersParams(Object.fromEntries(new URLSearchParams(q)))).toMatchObject({ view: 'ghost', advisorId: ID });
    expect(OFFERS_VIEWS).toContain('open');
  });
});
