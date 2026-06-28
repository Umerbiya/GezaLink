import 'server-only';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { type Metadata } from 'next';
import Link from 'next/link';
import {
  MapPin,
  CheckCircle,
  Star,
  Share2,
  Heart,
  ChevronRight,
  Home,
  Layers,
  ShieldCheck,
  Building2,
  Sofa,
  IdCard,
  BadgeCheck,
} from 'lucide-react';

import { prisma } from '@kiraylink/database';
import { getListingDetail, getSimilarListings } from '@kiraylink/api/public/listing-detail';
import { getServerSession } from '@kiraylink/api/auth';
import { MasonryGallery, type GalleryImage } from '@/src/components/listings/masonry-gallery';
import { ContactAgentCTA } from '@/src/components/listings/contact-agent-cta';
import { ScheduleShowingCTA } from '@/src/components/listings/schedule-showing-cta';
import { ShareListingButton } from '@/src/components/listings/ShareListingButton';
import Image from 'next/image';
import { getPublicImageUrl } from '@kiraylink/api/public/images';
import { ListingDetailSkeleton } from '@/src/components/listings/listing-detail-skeleton';
import { ListingMapWrapper } from '@/src/components/listings/listing-map-wrapper';

export const revalidate = 300; // 5-minute ISR

// ============================================================================
// TYPES
// ============================================================================

interface DetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

// ============================================================================
// HELPERS
// ============================================================================

function formatCurrency(val: string): string {
  const num = parseFloat(val);
  if (isNaN(num)) return 'ETB 0';
  return `ETB ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

// ============================================================================
// STATIC GENERATION
// ============================================================================

export async function generateStaticParams() {
  const topListings = await prisma.listing.findMany({
    where: { status: 'active', is_public: true, deleted_at: null },
    orderBy: [
      { is_boosted: 'desc' },
      { activated_at: 'desc' }
    ],
    select: { id: true },
    take: 100,
  });

  return topListings.map((l) => ({ id: l.id }));
}

// ============================================================================
// DYNAMIC SEO METADATA
// ============================================================================

export async function generateMetadata({ params }: DetailPageProps): Promise<Metadata> {
  const { id, locale } = await params;
  const listing = await getListingDetail(id);

  if (!listing) return { title: 'Listing Not Found | KirayLink' };

  const primaryImage = listing.media.find(m => m.is_primary)?.watermarked_url ?? listing.media[0]?.watermarked_url ?? undefined;

  const purposeLabel = listing.purpose === 'sale' ? 'Sale' : 'Rent';
  const meta = listing.property_metadata;
  const bedStr = meta?.bedrooms ? `${meta.bedrooms} bed` : '';
  const bathStr = meta?.bathrooms ? `${meta.bathrooms} bath` : '';
  const propType = listing.property_type || 'property';
  const prefix = bedStr && bathStr ? `${bedStr}, ${bathStr} ` : '';

  const title = `${listing.title} for ${purposeLabel} in ${listing.sub_city.name} | KirayLink`;
  const description = `${prefix}${propType} for ${purposeLabel}. ETB ${listing.price} in ${listing.sub_city.name}, Addis Ababa.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: primaryImage ? [{ url: primaryImage, width: 1200, height: 630 }] : [],
      type: 'website',
      locale: locale === 'am' ? 'am_ET' : 'en_ET',
      alternateLocale: locale === 'am' ? 'en_ET' : 'am_ET',
    },
    twitter: {
      card: 'summary_large_image',
      images: primaryImage ? [primaryImage] : [],
    },
    alternates: {
      canonical: `/${locale}/listings/${id}`,
      languages: {
        en: `/en/listings/${id}`,
        am: `/am/listings/${id}`,
      }
    }
  };
}

// ============================================================================
// PAGE WRAPPER — Suspense for CLS protection
// ============================================================================

export default async function ListingDetailPage({ params }: DetailPageProps) {
  const { id } = await params;
  return (
    <Suspense fallback={<ListingDetailSkeleton />}>
      <ListingDetailContent id={id} />
    </Suspense>
  );
}

// ============================================================================
// BREADCRUMBS
// ============================================================================

function Breadcrumbs({ subCity, subCityId, id }: { subCity: string; subCityId: string; id: string }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
      <Link href="/" className="flex items-center gap-1 hover:text-indigo-600 transition-colors">
        <Home size={14} /> Home
      </Link>
      <ChevronRight size={12} className="text-slate-300" />
      <Link href="/listings" className="hover:text-indigo-600 transition-colors">Listings</Link>
      <ChevronRight size={12} className="text-slate-300" />
      <Link href={`/listings?subcity=${subCityId}`} className="capitalize hover:text-indigo-600 transition-colors">
        {subCity}
      </Link>
      <ChevronRight size={12} className="text-slate-300" />
      <span className="max-w-[120px] truncate font-medium text-slate-700" title={id}>
        #{id.slice(0, 8)}
      </span>
    </nav>
  );
}

// ============================================================================
// SPEC CARD
// ============================================================================

function SpecCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
        {icon}
      </span>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">{label}</p>
        <p className="mt-0.5 text-sm font-semibold text-slate-900">{value}</p>
      </div>
    </div>
  );
}

// ============================================================================
// SERVER DATA FETCH + CONTENT RENDER
// ============================================================================

async function ListingDetailContent({ id }: { id: string }) {
  const listing = await getListingDetail(id);

  if (!listing) {
    notFound();
  }

  const { data: session } = await getServerSession();
  const isAuthenticated = !!session.user;

  let userProfile = null;
  if (isAuthenticated) {
    userProfile = await prisma.profile.findUnique({
      where: { id: session.user!.id },
      select: { id: true, full_name: true, phone_number: true, role: true },
    });
  }

  const sysConfig = await prisma.systemConfiguration.findUnique({
    where: { id: 'GLOBAL_SETTINGS' },
    select: { anti_leakage_threshold_etb: true },
  });
  const thresholdEtb = sysConfig?.anti_leakage_threshold_etb?.toString() || '0';

  const isPremium = listing.listing_tier === 'tier_2_premium';

  const galleryImages: GalleryImage[] = listing.media
    .filter(m => !!m.watermarked_url)
    .map((m, i) => ({
      url: m.watermarked_url as string,
      alt: `${listing.title} — image ${i + 1}`,
    }));

  const meta = listing.property_metadata;

  const schemaOrgJSONLD = {
    "@context": "https://schema.org",
    "@type": "RealEstateListing",
    "name": listing.title,
    "description": listing.description || "",
    "price": listing.price.toString(),
    "priceCurrency": "ETB",
    "address": {
      "@type": "PostalAddress",
      "addressLocality": listing.sub_city.name,
      "addressRegion": "Addis Ababa",
      "addressCountry": "ET"
    },
    ...(meta?.bedrooms ? { "numberOfRooms": meta.bedrooms } : {}),
    ...(meta?.area_sqm ? {
      "floorSize": { "@type": "QuantitativeValue", "value": meta.area_sqm, "unitCode": "MTK" }
    } : {})
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaOrgJSONLD) }}
      />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">

        {/* Breadcrumbs */}
        <Breadcrumbs subCity={listing.sub_city.name} subCityId={listing.sub_city.id} id={listing.id} />

        {/* Hero Header */}
        <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2">
              {isPremium && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">
                  <Star size={11} fill="currentColor" /> Premium Listing
                </span>
              )}
              {listing.is_boosted && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-yellow-400 bg-yellow-100 px-3 py-1 text-xs font-bold text-yellow-800">
                  Featured
                </span>
              )}
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {listing.title}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ShareListingButton
              title={listing.title}
              subcity={listing.sub_city.name}
              price={formatCurrency(listing.price)}
              url={`https://kiraylink.com/en/listings/${listing.id}`}
            />
            <button type="button" id="listing-save-btn" aria-label="Save to favorites"
              className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 shadow-sm transition-colors hover:border-rose-300 hover:text-rose-600">
              <Heart size={15} /> Save
            </button>
          </div>
        </div>

        {/* Subtitle row */}
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <p className="text-2xl font-bold text-emerald-600">
            {formatCurrency(listing.price)}
            <span className="text-sm font-medium text-emerald-800 ml-1">
              {listing.purpose === 'rent' ? '/ month' : 'total'}
            </span>
          </p>
          <span className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600">
            <MapPin size={13} className="text-indigo-500" /> {listing.sub_city.name}
            {meta?.woreda ? `, ${meta.woreda}` : ''}
          </span>
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700">
            <CheckCircle size={13} /> Verified Asset
          </span>
          {listing.activated_at && (
            <span className="text-sm text-slate-500">
              Listed {Math.max(1, Math.floor((Date.now() - new Date(listing.activated_at).getTime()) / (1000 * 60 * 60 * 24)))} days ago
            </span>
          )}
        </div>

        {/* Gallery */}
        <MasonryGallery images={galleryImages} isRealEstate={true} />

        {/* Two-column layout */}
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">

          {/* Left: content */}
          <div className="space-y-10 lg:col-span-2">
            <section aria-labelledby="overview-heading">
              <h2 id="overview-heading" className="mb-4 text-xl font-bold text-slate-900">Overview</h2>
              {listing.description ? (
                <div className="whitespace-pre-wrap leading-relaxed text-slate-700">
                  {/* Phase 4 requires "Read more" expand/collapse on mobile > 300 chars. For now we use basic CSS line-clamp trick or full text if short */}
                  <p className="line-clamp-none sm:line-clamp-none">{listing.description}</p>
                </div>
              ) : (
                <p className="italic text-slate-400">No description provided.</p>
              )}
            </section>

            <section aria-labelledby="specs-heading" className="border-t border-slate-200 pt-8">
              <h2 id="specs-heading" className="mb-5 flex items-center gap-2 text-xl font-bold text-slate-900">
                <Building2 size={20} className="text-indigo-500" /> Property Details
              </h2>
              {meta ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <SpecCard icon={<Building2 size={16} />} label="Bedrooms" value={meta.bedrooms} />
                  <SpecCard icon={<Building2 size={16} />} label="Bathrooms" value={meta.bathrooms} />
                  {meta.area_sqm && <SpecCard icon={<Building2 size={16} />} label="Area" value={`${meta.area_sqm} sqm`} />}
                  {meta.floor_count > 0 && <SpecCard icon={<Layers size={16} />} label="Floors" value={`${meta.floor_count} Floor${meta.floor_count > 1 ? 's' : ''}`} />}
                  <SpecCard icon={<Sofa size={16} />} label="Furnished" value={meta.is_furnished ? 'Furnished' : 'Unfurnished'} />
                  {meta.karta_id && isPremium && (
                    <SpecCard icon={<IdCard size={16} />} label="Karta ID" value={<span className="font-mono">{meta.karta_id}</span>} />
                  )}
                </div>
              ) : (
                <p className="text-slate-500 italic">Details not available.</p>
              )}
            </section>

            <section aria-labelledby="features-heading" className="border-t border-slate-200 pt-8">
              <h2 id="features-heading" className="mb-5 text-xl font-bold text-slate-900">Features & Amenities</h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  meta?.has_parking && 'Parking Space',
                  meta?.has_generator && 'Backup Generator',
                  meta?.has_water_tank && 'Water Storage Tank',
                  meta?.has_elevator && 'Elevator',
                  meta?.has_security_guard && '24/7 Security',
                  meta?.has_balcony_terrace && 'Balcony / Terrace',
                  meta?.is_furnished && 'Fully Furnished',
                ].filter(Boolean).map((f) => (
                  <li key={f as string} className="flex items-center gap-2.5 text-sm text-slate-700">
                    <BadgeCheck size={16} className="shrink-0 text-emerald-500" /> {f}
                  </li>
                ))}
              </ul>
              {/* If no amenities checked, display a fallback so it doesn't look empty */}
              {!meta?.has_parking && !meta?.has_generator && !meta?.has_water_tank && !meta?.has_elevator && !meta?.has_security_guard && !meta?.has_balcony_terrace && !meta?.is_furnished && (
                <p className="text-slate-500 italic text-sm">No specific amenities listed.</p>
              )}
            </section>

            <section aria-labelledby="map-heading" className="border-t border-slate-200 pt-8">
              <h2 id="map-heading" className="mb-5 flex items-center gap-2 text-xl font-bold text-slate-900">
                <MapPin size={20} className="text-indigo-500" /> Location Map
              </h2>
              <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 shadow-sm" style={{ height: '300px' }}>
                {listing.lat && listing.lng ? (
                  <ListingMapWrapper
                    lat={listing.lat}
                    lng={listing.lng}
                    title={listing.title}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center bg-slate-100">
                    <p className="text-slate-500 text-sm font-medium">Exact location available after contact</p>
                  </div>
                )}
              </div>
            </section>

          </div>

          {/* Right: sticky conversion rail */}
          <div className="lg:col-span-1">
            <div className="sticky top-24 space-y-4">
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
                <div className="p-6">
                  <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Asking Price</p>
                  <p className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">
                    {formatCurrency(listing.price)}
                  </p>
                  <p className="text-sm font-medium text-slate-500 mb-6">
                    {listing.purpose === 'rent' ? '/ month' : 'total'}
                  </p>

                  <div className="space-y-4">
                    {listing.show_direct_contact ? (
                      <div className="space-y-3">
                        {listing.whatsapp_link && (
                          <a href={listing.whatsapp_link} target="_blank" rel="noopener noreferrer"
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-green-700">
                            Chat on WhatsApp
                          </a>
                        )}
                        {listing.telegram_link && (
                          <a href={listing.telegram_link} target="_blank" rel="noopener noreferrer"
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-500 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-600">
                            Chat on Telegram
                          </a>
                        )}
                      </div>
                    ) : (
                      <ContactAgentCTA
                        isAuthenticated={isAuthenticated}
                        listingId={listing.id}
                        existingLeadId={listing.existing_lead_id}
                        userProfile={userProfile}
                        listingPrice={listing.price.toString()}
                        thresholdEtb={thresholdEtb}
                        listingStatus={listing.status}
                      />
                    )}

                    <ScheduleShowingCTA
                      isAuthenticated={isAuthenticated}
                      userRole={userProfile?.role}
                      listingId={listing.id}
                      existingLeadId={listing.existing_lead_id}
                      showDirectContact={listing.show_direct_contact}
                      hasActiveShowing={listing.has_active_showing}
                    />
                  </div>

                  <div className="mt-6 border-t border-slate-100 pt-5">
                    <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                      <ShieldCheck size={20} className="shrink-0 text-emerald-600" />
                      <div>
                        <p className="text-xs font-bold text-emerald-700">KirayLink Platform Guarantee</p>
                        <p className="text-[11px] text-emerald-600">Verified listing · No scams</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Similar Listings Section */}
        <SimilarListingsSection listingId={listing.id} />

      </div>
    </div>
  );
}

// ============================================================================
// SIMILAR LISTINGS
// ============================================================================

async function SimilarListingsSection({ listingId }: { listingId: string }) {
  const similar = await getSimilarListings(listingId);

  if (similar.length === 0) return null;

  return (
    <section className="mt-16 border-t border-slate-200 pt-12">
      <h2 className="mb-6 text-2xl font-bold text-slate-900">Similar Properties Nearby</h2>
      <div className="flex snap-x snap-mandatory overflow-x-auto pb-6 -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-2 md:grid-cols-3 gap-6">
        {similar.map(item => (
          <Link href={`/listings/${item.id}`} key={item.id} className="group relative shrink-0 w-[280px] sm:w-auto snap-center rounded-2xl border border-slate-200 bg-white p-3 shadow-sm hover:shadow-md transition-all">
            <div className="relative aspect-4/3 w-full overflow-hidden rounded-xl bg-slate-100">
              {item.primary_image_url ? (
                <Image
                  src={getPublicImageUrl(item.primary_image_url, 'card')}
                  alt={item.title}
                  fill
                  className="object-cover transition-transform duration-300 group-hover:scale-105"
                  sizes="(max-width: 768px) 100vw, 33vw"
                  placeholder="blur"
                  blurDataURL={getPublicImageUrl(item.primary_image_url, 'blur')}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-slate-400">No Image</div>
              )}
              <div className="absolute top-2 left-2 flex flex-col gap-1.5">
                {item.is_boosted && (
                  <span className="rounded bg-yellow-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-yellow-900 shadow-sm">
                    Featured
                  </span>
                )}
                {item.listing_tier === 'tier_2_premium' && (
                  <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white shadow-sm">
                    Premium
                  </span>
                )}
              </div>
              <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 backdrop-blur-sm">
                <p className="text-sm font-bold text-white">{formatCurrency(item.price)}</p>
              </div>
            </div>
            <div className="mt-3">
              <h3 className="truncate text-base font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors">{item.title}</h3>
              <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                <MapPin size={12} /> {item.sub_city.name}
              </p>
              <div className="mt-3 flex items-center gap-3 text-xs font-medium text-slate-600">
                {item.bedrooms > 0 && <span className="flex items-center gap-1"><Building2 size={14} /> {item.bedrooms} Beds</span>}
                {item.bathrooms > 0 && <span className="flex items-center gap-1"><Sofa size={14} /> {item.bathrooms} Baths</span>}
                {item.area_sqm && <span className="flex items-center gap-1"><Layers size={14} /> {item.area_sqm} m²</span>}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
