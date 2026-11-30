/**
 * Property type → its `card.type*` catalog key, so a listing's type is shown in the visitor's
 * language ("አፓርትመንት") rather than the raw enum title-cased ("Apartment").
 */
const TYPE_KEYS = {
  house: 'typeHouse',
  apartment: 'typeApartment',
  condo: 'typeCondo',
  commercial: 'typeCommercial',
  land: 'typeLand',
} as const;

type TypeKey = (typeof TYPE_KEYS)[keyof typeof TYPE_KEYS];

/** "under_construction" → "Under construction": last resort for a value the catalog does not know. */
export function humanize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ') : value;
}

/** Localized label for a property type; unknown types fall back to the humanized enum. */
export function propertyTypeLabel(t: (key: TypeKey) => string, type: string): string {
  const key = TYPE_KEYS[type as keyof typeof TYPE_KEYS];
  return key ? t(key) : humanize(type);
}
