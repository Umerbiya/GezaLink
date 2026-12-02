/**
 * Structured data for the public lister pages (S3.5, spec §4): `RealEstateAgent` for an agency, `Person` for an individual.
 * Only what the page already shows is in it. A person's phone number, email and surname are not (the page does not have them),
 * and the licence number appears only when the SQL function returned it, which it does only for a Verified Agency.
 */
import { resolveMediaUrl } from '@Gezalink/api/media-url';

import { SITE_URL } from '@/lib/seo';

export interface AgencyLd {
  business_name: string;
  slug: string;
  logo_key: string | null;
  cover_key: string | null;
  about_en: string | null;
  about_am: string | null;
  office_address: string | null;
  sub_city_name: string | null;
  city_name: string | null;
  office_phone: string | null;
  website: string | null;
  languages: string[];
  license_number: string | null;
}

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', am: 'Amharic', om: 'Oromo', ti: 'Tigrinya', so: 'Somali', aa: 'Afar' };

const abs = (key: string | null): string | undefined => {
  const url = resolveMediaUrl(key);
  return url ? (url.startsWith('http') ? url : `${SITE_URL}/${url.replace(/^\/+/, '')}`) : undefined;
};

export function agencyJsonLd(a: AgencyLd, locale: string): Record<string, unknown> {
  const about = (locale === 'am' ? a.about_am ?? a.about_en : a.about_en ?? a.about_am) ?? undefined;
  const address = a.office_address || a.sub_city_name || a.city_name
    ? {
        '@type': 'PostalAddress',
        streetAddress: a.office_address ?? undefined,
        addressLocality: a.sub_city_name ?? a.city_name ?? undefined,
        addressRegion: a.sub_city_name && a.city_name ? a.city_name : undefined,
        addressCountry: 'ET',
      }
    : undefined;
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'RealEstateAgent',
    '@id': `${SITE_URL}/${locale}/agencies/${a.slug}`,
    name: a.business_name,
    url: `${SITE_URL}/${locale}/agencies/${a.slug}`,
    description: about,
    logo: abs(a.logo_key),
    image: abs(a.cover_key) ?? abs(a.logo_key),
    telephone: a.office_phone ?? undefined,
    sameAs: a.website ? [a.website] : undefined,
    address,
    knowsLanguage: a.languages.length ? a.languages.map((l) => LANGUAGE_NAMES[l] ?? l) : undefined,
    identifier: a.license_number ? { '@type': 'PropertyValue', name: 'Trade licence', value: a.license_number } : undefined,
  };
  return stripUndefined(ld);
}

export function personJsonLd(p: { profile_id: string; display_name: string; avatar_key: string | null }, locale: string): Record<string, unknown> {
  return stripUndefined({
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': `${SITE_URL}/${locale}/users/${p.profile_id}`,
    name: p.display_name,
    url: `${SITE_URL}/${locale}/users/${p.profile_id}`,
    image: abs(p.avatar_key),
  });
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}
