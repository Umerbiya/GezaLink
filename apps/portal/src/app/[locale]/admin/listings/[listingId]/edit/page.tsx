import { getListing, getListingMedia, getListingVideo, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { ListingForm } from '@/components/listings/ListingForm';
import { notFound, redirect } from 'next/navigation';

interface PageProps {
  params: { listingId: string };
}

export async function generateMetadata({ params }: PageProps) {
  const { listingId } = await params;
  return { title: `Edit Listing | Gezalink Portal` };
}

export default async function EditListingPage({ params }: PageProps) {
  const { listingId } = await params;
  const [{ data: actor }, { data: listing, error }, { data: media }, { data: video }] = await Promise.all([
    getMyProfile(),
    getListing(listingId),
    getListingMedia(listingId),
    getListingVideo(listingId),
  ]);

  if (!actor) redirect('/auth/login');
  if (error || !listing) notFound();

  let assignedSubCityId: string | undefined;
  if (actor.role === 'subcity_admin') {
    const ap = await (prisma as any).subCityAdminProfile.findUnique({ where: { id: actor.id } });
    assignedSubCityId = ap?.assigned_sub_city_id;
  }

  const [subCities, brokers] = await Promise.all([
    prisma.subCity.findMany({
      orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
      select: { id: true, name: true, city: { select: { name: true } } },
    }),
    actor.role !== 'local_broker'
      ? (prisma as any).localBrokerProfile.findMany({
        where: { is_active: true, compliance_flag: false },
        select: { id: true, tier: true, profile: { select: { full_name: true, phone_number: true } } },
        orderBy: { profile: { full_name: 'asc' } },
      })
      : [],
  ]);

  // Map DB record back to form shape
  const initialData = {
    title: listing.title,
    description: listing.description ?? '',
    price: listing.price,

    property_type: listing.property_type,
    purpose: listing.purpose,
    construction_status: listing.construction_status ?? undefined,
    is_negotiable: listing.is_negotiable ?? false,
    is_single_unit: listing.is_single_unit ?? true,
    deal_price: listing.deal_price ?? '',
    deal_expires_at: listing.deal_expires_at?.toISOString() ?? '',
    sub_city_id: listing.sub_city_id,
    listing_source: listing.listing_source,
    lat: listing.lat ?? '',
    lng: listing.lng ?? '',
    woreda: listing.property_metadata?.woreda ?? '',
    karta_id: listing.property_metadata?.karta_id ?? '',
    bedrooms: listing.property_metadata?.bedrooms ?? 0,
    bathrooms: listing.property_metadata?.bathrooms ?? 0,
    kitchens: listing.property_metadata?.kitchens ?? undefined,
    area_sqm: listing.property_metadata?.area_sqm ?? '',
    floor_count: listing.property_metadata?.floor_count ?? 0,
    is_furnished: listing.property_metadata?.is_furnished ?? false,
    has_parking: listing.property_metadata?.has_parking ?? false,
    has_generator: listing.property_metadata?.has_generator ?? false,
    has_water_tank: listing.property_metadata?.has_water_tank ?? false,
    has_elevator: listing.property_metadata?.has_elevator ?? false,
    has_security_guard: listing.property_metadata?.has_security_guard ?? false,
    has_balcony_terrace: listing.property_metadata?.has_balcony_terrace ?? false,
    nearby_schools: listing.property_metadata?.nearby_schools ?? [],
    nearby_hospitals: listing.property_metadata?.nearby_hospitals ?? [],
    nearby_markets: listing.property_metadata?.nearby_markets ?? [],
    utilities_status: (listing.property_metadata?.utilities_status as Record<string, boolean>) ?? {},
    local_broker_id: listing.local_broker_id ?? '',
    owner_id: listing.listing_source === 'owner_self_listed' ? listing.owner_id : '',
  };

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ListingForm
        mode="edit"
        listingId={listingId}
        currentStatus={listing.status}
        initialData={initialData as any}
        initialOwner={listing.listing_source === 'owner_self_listed' && listing.owner ? {
          id: listing.owner.id,
          full_name: listing.owner.full_name,
          phone_number: listing.owner.phone_number,
        } : undefined}
        initialMedia={(media ?? []) as any}
        initialVideo={video as any}
        subCities={subCities}
        brokers={brokers}
        actorRole={actor.role}
        assignedSubCityId={assignedSubCityId}
      />
    </div>
  );
}
