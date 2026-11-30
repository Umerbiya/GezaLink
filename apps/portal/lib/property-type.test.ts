import { describe, expect, it } from 'vitest';
import { humanize, propertyTypeLabel } from './property-type';

describe('propertyTypeLabel', () => {
  const t = (key: string) => `[${key}]`;

  it('maps every known type to its card.type* key', () => {
    expect(propertyTypeLabel(t, 'house')).toBe('[typeHouse]');
    expect(propertyTypeLabel(t, 'apartment')).toBe('[typeApartment]');
    expect(propertyTypeLabel(t, 'condo')).toBe('[typeCondo]');
    expect(propertyTypeLabel(t, 'commercial')).toBe('[typeCommercial]');
    expect(propertyTypeLabel(t, 'land')).toBe('[typeLand]');
  });

  it('falls back to a humanized enum for a type the catalog does not know', () => {
    expect(propertyTypeLabel(t, 'villa_estate')).toBe('Villa estate');
  });
});

describe('humanize', () => {
  it('capitalizes and replaces underscores', () => {
    expect(humanize('under_construction')).toBe('Under construction');
  });
  it('leaves an empty value alone', () => {
    expect(humanize('')).toBe('');
  });
});
