import { BedDouble, Bath, Maximize, Building2, type LucideIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { propertyTypeLabel } from '@/lib/property-type';

/**
 * The four facts a buyer scans first: bedrooms, bathrooms, area, property type. They appear here
 * and nowhere else on the page (the Details list holds everything that is not one of these), so
 * nothing is stated twice (audit X-03). Zero bedrooms or bathrooms (land, commercial) are skipped.
 */
export async function ListingFacts({
  propertyType,
  bedrooms,
  bathrooms,
  areaSqm,
}: {
  propertyType: string;
  bedrooms: number | null | undefined;
  bathrooms: number | null | undefined;
  areaSqm: string | null | undefined;
}) {
  const t = await getTranslations('listingDetail');
  const tCard = await getTranslations('card');

  const facts = [
    bedrooms && bedrooms > 0 ? { icon: BedDouble, label: t('specBeds', { count: bedrooms }) } : null,
    bathrooms && bathrooms > 0 ? { icon: Bath, label: t('specBaths', { count: bathrooms }) } : null,
    areaSqm ? { icon: Maximize, label: `${areaSqm} m²` } : null,
    { icon: Building2, label: propertyTypeLabel(tCard, propertyType) },
  ].filter(Boolean) as { icon: LucideIcon; label: string }[];

  return (
    <ul aria-label={t('factsAria')} className="flex flex-wrap gap-2 border-y border-border py-4">
      {facts.map((f) => (
        <li key={f.label} className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-3 py-1.5 text-sm font-medium">
          <f.icon className="size-4 text-brand-text" aria-hidden /> {f.label}
        </li>
      ))}
    </ul>
  );
}
