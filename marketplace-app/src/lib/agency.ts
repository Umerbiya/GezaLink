/**
 * The agency form's pure rules (S6.4). The same as the portal's `apps/portal/lib/agency.ts` (and the service's `identity/rules.ts`); the
 * server's door re-checks every one, so these only keep a person from sending a form that is bound to be refused. `agency.test.ts` runs the
 * portal's cases on this copy.
 */
export const AGENCY_LANGUAGES = ['en', 'am', 'om', 'ti', 'so', 'aa'] as const;
export const LANGUAGE_LABELS: Record<(typeof AGENCY_LANGUAGES)[number], string> = {
  en: 'English',
  am: 'አማርኛ',
  om: 'Afaan Oromoo',
  ti: 'ትግርኛ',
  so: 'Soomaali',
  aa: 'Afar',
};
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MIN_SLUG = 3;
export const MAX_SLUG = 60;

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
}

export const isValidSlug = (slug: string): boolean => slug.length >= MIN_SLUG && slug.length <= MAX_SLUG && SLUG_PATTERN.test(slug);

/** `''` -> `null`, otherwise the trimmed text: what the door stores for an empty optional field. */
export const blankToNull = (value: string): string | null => {
  const t = value.trim();
  return t === '' ? null : t;
};

export interface AgencyDraft {
  businessName: string;
  slug: string;
  aboutEn: string;
  aboutAm: string;
  address: string;
  phone: string;
  website: string;
  languages: string[];
  /** Not typed into: the saved sub-city (set on the web) and the object keys of the logo and cover. */
  subCityId: string | null;
  logoKey: string | null;
  coverKey: string | null;
}

/** The saved page as the form's draft. */
export function draftOfAgency(a: {
  business_name: string;
  slug: string;
  about_en: string | null;
  about_am: string | null;
  office_address: string | null;
  office_phone: string | null;
  website: string | null;
  languages: string[];
  sub_city_id: string | null;
  logo_key: string | null;
  cover_key: string | null;
}): AgencyDraft {
  return {
    businessName: a.business_name,
    slug: a.slug,
    aboutEn: a.about_en ?? '',
    aboutAm: a.about_am ?? '',
    address: a.office_address ?? '',
    phone: a.office_phone ?? '',
    website: a.website ?? '',
    languages: a.languages,
    subCityId: a.sub_city_id,
    logoKey: a.logo_key,
    coverKey: a.cover_key,
  };
}

export type AgencyFieldError = 'businessName' | 'slug' | 'website' | 'languages';

/** The fields that would be refused, so the form can point at them before the call. `slug` is checked only when `needsSlug` (a new agency). */
export function validateAgencyDraft(draft: AgencyDraft, needsSlug: boolean): AgencyFieldError[] {
  const errors: AgencyFieldError[] = [];
  const name = draft.businessName.trim();
  if (name.length === 0 || name.length > 160) errors.push('businessName');
  if (needsSlug && !isValidSlug(draft.slug)) errors.push('slug');
  const site = draft.website.trim();
  if (site !== '' && !/^https?:\/\/\S+$/i.test(site)) errors.push('website');
  if (draft.languages.length === 0 || draft.languages.some((l) => !(AGENCY_LANGUAGES as readonly string[]).includes(l))) errors.push('languages');
  return errors;
}

export function toAgencyForm(draft: AgencyDraft) {
  return {
    business_name: draft.businessName.trim(),
    about_en: blankToNull(draft.aboutEn),
    about_am: blankToNull(draft.aboutAm),
    office_address: blankToNull(draft.address),
    office_phone: blankToNull(draft.phone),
    website: blankToNull(draft.website),
    languages: draft.languages,
    sub_city_id: draft.subCityId,
    logo_key: draft.logoKey,
    cover_key: draft.coverKey,
  };
}
