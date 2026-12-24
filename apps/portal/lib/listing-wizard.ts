/**
 * The 7-step listing wizard's pure logic (S3.5, spec `listing-lifecycle.md` §1/§2): the steps, the values a form holds, how they
 * become a `saveDraft` / `updateListing` payload, and which fields each step needs before "Continue" is offered. The server is
 * still the authority (`missingForSubmit` and the six automated checks); this keeps a lister from walking past an empty field.
 *
 * No React and no network, so a test walks every step.
 */

export const WIZARD_STEPS = ['purpose', 'location', 'details', 'amenities', 'photos', 'price', 'review'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const PROPERTY_TYPES = ['apartment', 'house', 'condo', 'commercial', 'land'] as const;
export const PURPOSES = ['rent', 'sale'] as const;
export const CONSTRUCTION_STATUSES = ['ready_to_move', 'under_construction', 'off_plan'] as const;

/** The amenity columns of `property_metadata` (step 4). */
export const AMENITIES = ['has_parking', 'has_generator', 'has_water_tank', 'has_elevator', 'has_security_guard', 'has_balcony_terrace'] as const;
export type Amenity = (typeof AMENITIES)[number];

/** Limits the service enforces (`modules/listings/rules.ts`), restated for the form. */
export const LIMITS = { minTitle: 10, maxTitle: 200, minDescription: 80, maxDescription: 5000, minPhotos: 3, maxPhotos: 20 } as const;

/** What the lister sees as an Ethiopian default: the map opens on Addis Ababa until a pin is placed. */
export const DEFAULT_MAP_CENTER = { lat: 9.0192, lng: 38.7525 } as const;

export interface CityOption {
  id: string;
  name: string;
  is_active: boolean;
  sub_cities: { id: string; name: string; is_active: boolean }[];
}

/**
 * What the location step offers: active cities with at least one active sub-city. The saved sub-city (and its city) stays in the
 * list even when switched off, so an existing listing still shows where it is.
 */
export function cityOptions(cities: CityOption[], savedSubCityId: string): CityOption[] {
  return cities.flatMap((c) => {
    const sub_cities = c.sub_cities.filter((s) => s.id === savedSubCityId || (c.is_active && s.is_active));
    return sub_cities.length > 0 ? [{ ...c, sub_cities }] : [];
  });
}

export interface WizardValues {
  purpose: (typeof PURPOSES)[number] | '';
  property_type: (typeof PROPERTY_TYPES)[number] | '';
  sub_city_id: string;
  neighborhood: string;
  lat: number | null;
  lng: number | null;
  title: string;
  description: string;
  bedrooms: string;
  bathrooms: string;
  area_sqm: string;
  floor_count: string;
  is_furnished: boolean;
  construction_status: (typeof CONSTRUCTION_STATUSES)[number];
  amenities: Amenity[];
  price: string;
  is_negotiable: boolean;
  /** `YYYY-MM-DD` or empty. */
  available_from: string;
}

export const emptyValues = (): WizardValues => ({
  purpose: '', property_type: '', sub_city_id: '', neighborhood: '', lat: null, lng: null, title: '', description: '',
  bedrooms: '', bathrooms: '', area_sqm: '', floor_count: '', is_furnished: false, construction_status: 'ready_to_move',
  amenities: [], price: '', is_negotiable: false, available_from: '',
});

/** The listing detail the service returns, as far as the form needs it. */
export interface DetailLike {
  title: string;
  description: string | null;
  price: string;
  property_type: string;
  purpose: string;
  sub_city_id: string;
  neighborhood: string | null;
  lat: string | null;
  lng: string | null;
  is_negotiable: boolean;
  construction_status: string;
  available_from?: string | null;
  metadata: {
    bedrooms: number; bathrooms: number; area_sqm: string | null; floor_count: number; is_furnished: boolean;
  } & Record<Amenity, boolean> | null;
}

const asNum = (v: string): number | null => {
  const t = v.trim().replace(/,/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

export function fromDetail(d: DetailLike): WizardValues {
  const m = d.metadata;
  return {
    purpose: (PURPOSES as readonly string[]).includes(d.purpose) ? (d.purpose as WizardValues['purpose']) : '',
    property_type: (PROPERTY_TYPES as readonly string[]).includes(d.property_type) ? (d.property_type as WizardValues['property_type']) : '',
    sub_city_id: d.sub_city_id,
    neighborhood: d.neighborhood ?? '',
    lat: d.lat === null ? null : Number(d.lat),
    lng: d.lng === null ? null : Number(d.lng),
    title: d.title,
    description: d.description ?? '',
    bedrooms: m ? String(m.bedrooms) : '',
    bathrooms: m ? String(m.bathrooms) : '',
    area_sqm: m?.area_sqm ? String(Number(m.area_sqm)) : '',
    floor_count: m ? String(m.floor_count) : '',
    is_furnished: m?.is_furnished ?? false,
    construction_status: (CONSTRUCTION_STATUSES as readonly string[]).includes(d.construction_status)
      ? (d.construction_status as WizardValues['construction_status']) : 'ready_to_move',
    amenities: m ? AMENITIES.filter((a) => m[a]) : [],
    price: Number(d.price) > 0 ? String(Number(d.price)) : '',
    is_negotiable: d.is_negotiable,
    available_from: d.available_from ?? '',
  };
}

/** The fields each step owns: `toPayload(values, step)` sends only these, so a save never overwrites what another step holds. */
export const STEP_FIELDS: Record<WizardStep, readonly string[]> = {
  purpose: ['purpose', 'property_type'],
  location: ['sub_city_id', 'neighborhood', 'lat', 'lng'],
  details: ['title', 'description', 'bedrooms', 'bathrooms', 'area_sqm', 'floor_count', 'is_furnished', 'construction_status'],
  amenities: [...AMENITIES],
  photos: [],
  price: ['price', 'is_negotiable', 'available_from'],
  review: [],
};

export interface SavePayload {
  purpose?: string; property_type?: string; sub_city_id?: string; neighborhood?: string | null; lat?: number | null; lng?: number | null;
  title?: string; description?: string | null; bedrooms?: number; bathrooms?: number; area_sqm?: number | null; floor_count?: number;
  is_furnished?: boolean; construction_status?: string; price?: number; is_negotiable?: boolean; available_from?: string | null;
  has_parking?: boolean; has_generator?: boolean; has_water_tank?: boolean; has_elevator?: boolean; has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
}

/** The save payload for one step, or every step when `step` is omitted (the "Save changes" of a live listing). */
export function toPayload(v: WizardValues, step?: WizardStep): SavePayload {
  const all: SavePayload = {};
  const want = (s: WizardStep) => step === undefined || step === s;
  if (want('purpose')) {
    if (v.purpose) all.purpose = v.purpose;
    if (v.property_type) all.property_type = v.property_type;
  }
  if (want('location')) {
    if (v.sub_city_id) all.sub_city_id = v.sub_city_id;
    all.neighborhood = v.neighborhood.trim() === '' ? null : v.neighborhood.trim();
    all.lat = v.lat;
    all.lng = v.lng;
  }
  if (want('details')) {
    all.title = v.title.trim();
    all.description = v.description.trim() === '' ? null : v.description.trim();
    const beds = asNum(v.bedrooms), baths = asNum(v.bathrooms), floors = asNum(v.floor_count);
    if (beds !== null) all.bedrooms = Math.trunc(beds);
    if (baths !== null) all.bathrooms = Math.trunc(baths);
    if (floors !== null) all.floor_count = Math.trunc(floors);
    all.area_sqm = asNum(v.area_sqm);
    all.is_furnished = v.is_furnished;
    all.construction_status = v.construction_status;
  }
  if (want('amenities')) for (const a of AMENITIES) all[a] = v.amenities.includes(a);
  if (want('price')) {
    const p = asNum(v.price);
    if (p !== null) all.price = p;
    all.is_negotiable = v.is_negotiable;
    all.available_from = v.available_from === '' ? null : v.available_from;
  }
  return all;
}

export type FieldError =
  | 'required' | 'titleShort' | 'titleLong' | 'descriptionShort' | 'descriptionLong' | 'number' | 'pricePositive' | 'coordinates'
  | 'photosFew';

/** The problems that stop "Continue" on `step`, keyed by field. Empty means the step is complete. */
export function validateStep(step: WizardStep, v: WizardValues, ctx: { photoCount?: number } = {}): Partial<Record<string, FieldError>> {
  const e: Partial<Record<string, FieldError>> = {};
  const intField = (key: 'bedrooms' | 'bathrooms' | 'floor_count', max: number) => {
    const n = asNum(v[key]);
    if (v[key].trim() === '') e[key] = 'required';
    else if (n === null || !Number.isInteger(n) || n < (key === 'floor_count' ? -3 : 0) || n > max) e[key] = 'number';
  };
  switch (step) {
    case 'purpose':
      if (!v.purpose) e.purpose = 'required';
      if (!v.property_type) e.property_type = 'required';
      break;
    case 'location':
      if (!v.sub_city_id) e.sub_city_id = 'required';
      if ((v.lat === null) !== (v.lng === null)) e.lat = 'coordinates';
      break;
    case 'details': {
      const title = v.title.trim().length;
      if (title === 0) e.title = 'required';
      else if (title < LIMITS.minTitle) e.title = 'titleShort';
      else if (title > LIMITS.maxTitle) e.title = 'titleLong';
      const desc = v.description.trim().length;
      if (desc === 0) e.description = 'required';
      else if (desc < LIMITS.minDescription) e.description = 'descriptionShort';
      else if (desc > LIMITS.maxDescription) e.description = 'descriptionLong';
      // Land has no rooms; every other type needs them.
      if (v.property_type !== 'land') {
        intField('bedrooms', 50);
        intField('bathrooms', 50);
      }
      intField('floor_count', 200);
      if (v.area_sqm.trim() !== '') {
        const a = asNum(v.area_sqm);
        if (a === null || a <= 0 || a > 1_000_000) e.area_sqm = 'number';
      }
      break;
    }
    case 'photos':
      if ((ctx.photoCount ?? 0) < LIMITS.minPhotos) e.photos = 'photosFew';
      break;
    case 'price': {
      const p = asNum(v.price);
      if (v.price.trim() === '') e.price = 'required';
      else if (p === null || p <= 0) e.price = 'pricePositive';
      if (v.available_from !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(v.available_from)) e.available_from = 'number';
      break;
    }
    default:
      break;
  }
  return e;
}

/** The first step with a problem, so the review step can send the lister back to it; `null` when every step is complete. */
export function firstIncompleteStep(v: WizardValues, photoCount: number): WizardStep | null {
  for (const s of WIZARD_STEPS) if (Object.keys(validateStep(s, v, { photoCount })).length > 0) return s;
  return null;
}

/** Which step fixes a field the server reported missing (`incomplete_listing` details, or a failed check). */
export function stepForField(field: string): WizardStep {
  if (field === 'title' || field === 'description') return 'details';
  if (field === 'price') return 'price';
  if (field === 'photos') return 'photos';
  return 'details';
}

/** Statuses the wizard saves as you type (nobody is reviewing them). Every other editable status has an explicit "Save changes". */
export const AUTOSAVE_STATUSES = ['draft', 'rejected'] as const;
export const EDITABLE_IN_WIZARD = ['draft', 'rejected', 'pending_review', 'active', 'paused', 'under_offer', 'expired'] as const;
export const isAutosaveStatus = (s: string): boolean => (AUTOSAVE_STATUSES as readonly string[]).includes(s);
export const isEditableInWizard = (s: string): boolean => (EDITABLE_IN_WIZARD as readonly string[]).includes(s);

/** Photos smaller than this are likely to read as poor (spec §2 image quality: 800×600). A hint, never a block. */
export const MIN_PHOTO_PIXELS = { width: 800, height: 600 } as const;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type PhotoHint = 'small' | 'portrait' | null;
export function photoHint(width: number, height: number): PhotoHint {
  if (Math.max(width, height) < MIN_PHOTO_PIXELS.width || Math.min(width, height) < MIN_PHOTO_PIXELS.height) return 'small';
  if (height > width * 1.3) return 'portrait';
  return null;
}

/** `move` an element of `ids` by one place; out of range returns the list unchanged. */
export function moveId(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i === -1 || j < 0 || j >= ids.length) return [...ids];
  const out = [...ids];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Drop `id` where `target` is (drag and drop). */
export function dropBefore(ids: readonly string[], id: string, target: string): string[] {
  if (id === target) return [...ids];
  const without = ids.filter((x) => x !== id);
  const at = without.indexOf(target);
  if (at === -1) return [...ids];
  without.splice(at, 0, id);
  return without;
}
