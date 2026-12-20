/**
 * The columns of the import sheet. One list drives the template (headers, notes, drop-downs), the parser and the instructions page, so they
 * cannot drift. A header is matched after `normalizeHeader`, against the key and the aliases.
 */

export type ColumnKind = 'ref' | 'text' | 'longtext' | 'number' | 'int' | 'bool' | 'date' | 'purpose' | 'property_type' | 'construction' | 'sub_city';

export interface ImportColumn {
  key: string;
  kind: ColumnKind;
  required: boolean;
  /** What the person sees as the header in the template. */
  header: string;
  aliases: string[];
  help: string;
  example: string | number | boolean;
}

export const PURPOSES = ['rent', 'sale'] as const;
export const PROPERTY_TYPES = ['apartment', 'house', 'condo', 'commercial', 'land'] as const;
export const CONSTRUCTION_STATUSES = ['ready_to_move', 'under_construction', 'off_plan'] as const;

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  { key: 'external_ref', kind: 'ref', required: true, header: 'external_ref', aliases: ['reference', 'ref', 'property_ref', 'property_id', 'id'], example: 'BOLE-0001',
    help: 'Your own reference for this property. Unique in your sheet and never changed afterwards: it is how a later sheet finds the same listing again.' },
  { key: 'purpose', kind: 'purpose', required: true, header: 'purpose', aliases: ['for', 'listing_type', 'type_of_offer'], example: 'rent',
    help: 'rent or sale.' },
  { key: 'property_type', kind: 'property_type', required: true, header: 'property_type', aliases: ['type', 'category'], example: 'apartment',
    help: 'apartment, house, condo, commercial or land.' },
  { key: 'title_en', kind: 'text', required: false, header: 'title_en', aliases: ['title', 'title_english'], example: 'Two bedroom apartment near Bole Atlas',
    help: 'Title in English. At least one of title_en and title_am is needed.' },
  { key: 'title_am', kind: 'text', required: false, header: 'title_am', aliases: ['title_amharic'], example: 'ባለ ሁለት መኝታ አፓርታማ',
    help: 'Title in Amharic.' },
  { key: 'description_en', kind: 'longtext', required: false, header: 'description_en', aliases: ['description', 'description_english'], example: 'Bright, second floor, parking.',
    help: 'Description in English.' },
  { key: 'description_am', kind: 'longtext', required: false, header: 'description_am', aliases: ['description_amharic'], example: 'ብሩህ፣ ሁለተኛ ፎቅ፣ የመኪና ማቆሚያ።',
    help: 'Description in Amharic.' },
  { key: 'price', kind: 'number', required: true, header: 'price', aliases: ['price_etb', 'amount'], example: 45000,
    help: 'In Ethiopian birr (ETB), VAT included. Per month for a rent, the full price for a sale. Digits only; commas are fine.' },
  { key: 'is_negotiable', kind: 'bool', required: false, header: 'is_negotiable', aliases: ['negotiable'], example: true, help: 'yes or no.' },
  { key: 'city', kind: 'text', required: false, header: 'city', aliases: [], example: 'Addis Ababa',
    help: 'Optional. Only needed when two cities have a sub-city of the same name.' },
  { key: 'sub_city', kind: 'sub_city', required: true, header: 'sub_city', aliases: ['subcity'], example: 'Bole',
    help: 'The sub-city exactly as the Lookups sheet spells it.' },
  { key: 'neighborhood', kind: 'text', required: false, header: 'neighborhood', aliases: ['neighbourhood', 'location'], example: 'Bole Atlas', help: 'A place name inside the sub-city.' },
  { key: 'woreda', kind: 'text', required: false, header: 'woreda', aliases: [], example: '03', help: 'Optional.' },
  { key: 'lat', kind: 'number', required: false, header: 'lat', aliases: ['latitude'], example: 9.0123, help: 'Decimal degrees. Leave both lat and lng empty if unknown.' },
  { key: 'lng', kind: 'number', required: false, header: 'lng', aliases: ['longitude', 'lon', 'long'], example: 38.7654, help: 'Decimal degrees.' },
  { key: 'bedrooms', kind: 'int', required: false, header: 'bedrooms', aliases: ['beds'], example: 2, help: 'A whole number.' },
  { key: 'bathrooms', kind: 'int', required: false, header: 'bathrooms', aliases: ['baths'], example: 1, help: 'A whole number.' },
  { key: 'kitchens', kind: 'int', required: false, header: 'kitchens', aliases: [], example: 1, help: 'A whole number.' },
  { key: 'floor_count', kind: 'int', required: false, header: 'floor_count', aliases: ['floors'], example: 1, help: 'Number of floors in the property.' },
  { key: 'area_sqm', kind: 'number', required: false, header: 'area_sqm', aliases: ['area_m2', 'size_sqm', 'size'], example: 85.5, help: 'Square metres.' },
  { key: 'is_furnished', kind: 'bool', required: false, header: 'is_furnished', aliases: ['furnished'], example: true, help: 'yes or no.' },
  { key: 'has_parking', kind: 'bool', required: false, header: 'has_parking', aliases: ['parking'], example: true, help: 'yes or no.' },
  { key: 'has_generator', kind: 'bool', required: false, header: 'has_generator', aliases: ['generator'], example: false, help: 'yes or no.' },
  { key: 'has_water_tank', kind: 'bool', required: false, header: 'has_water_tank', aliases: ['water_tank'], example: true, help: 'yes or no.' },
  { key: 'has_elevator', kind: 'bool', required: false, header: 'has_elevator', aliases: ['elevator', 'lift'], example: false, help: 'yes or no.' },
  { key: 'has_security_guard', kind: 'bool', required: false, header: 'has_security_guard', aliases: ['security_guard', 'security'], example: true, help: 'yes or no.' },
  { key: 'has_balcony_terrace', kind: 'bool', required: false, header: 'has_balcony_terrace', aliases: ['balcony', 'terrace'], example: true, help: 'yes or no.' },
  { key: 'construction_status', kind: 'construction', required: false, header: 'construction_status', aliases: ['status_of_construction'], example: 'ready_to_move',
    help: 'ready_to_move, under_construction or off_plan.' },
  { key: 'available_from', kind: 'date', required: false, header: 'available_from', aliases: ['available', 'move_in_date'], example: '2027-01-15',
    help: 'A date as YYYY-MM-DD (or a real date cell).' },
  { key: 'agent_display_name', kind: 'text', required: false, header: 'agent_display_name', aliases: ['contact_name', 'agent'], example: 'Abebe K.',
    help: 'The name shown on the listing as the contact person. Optional.' },
] as const;

/** Lower case, accents and everything that is not a letter or digit folded to one underscore: "Sub-City " and "sub_city" are the same header. */
export function normalizeHeader(h: unknown): string {
  return String(h ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
}

const BY_HEADER: ReadonlyMap<string, ImportColumn> = new Map(
  IMPORT_COLUMNS.flatMap((c) => [c.key, ...c.aliases].map((a) => [normalizeHeader(a), c] as const)),
);

export function columnForHeader(h: unknown): ImportColumn | undefined {
  return BY_HEADER.get(normalizeHeader(h));
}
