import { getMyProfile } from '@Gezalink/api';
import { getListing, getCompletedShowings } from '@Gezalink/api';
import { notFound, redirect } from 'next/navigation';
import { DealClosedForm } from '@/components/transactions/DealClosedForm';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@Gezalink/database';

interface PageProps {
  params: Promise<{ listingId: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Close Deal | Gezalink Portal` };
}

const NO_BROKER_SOURCES = new Set(['owner_self_listed', 'subcity_admin_sourced']);

export default async function CloseDealPage({ params }: PageProps) {
  const resolved = await params;

  // RBAC: only subcity_admin can close deals
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'subcity_admin') {
    redirect('/dashboard');
  }

  const { data: listing, error } = await getListing(resolved.listingId);
  const { data: showings } = await getCompletedShowings(resolved.listingId);

  if (error || !listing) notFound();

  if (listing.status !== 'active') {
    return (
      <div className="flex h-full flex-col items-center justify-center space-y-4">
        <p className="text-muted-foreground">Only active listings can be closed.</p>
        <Link href={`/dashboard/listings/${resolved.listingId}/edit`}>
          <Button variant="outline">Back to Listing</Button>
        </Link>
      </div>
    );
  }

  // Load commission setting for this listing's source so we can preview splits
  const commissionSetting = await prisma.commissionSetting.findUnique({
    where: { listing_source: listing.listing_source as any },
    select: {
      broker_share_percentage: true,
      subcity_admin_share_percentage: true,
      city_admin_share_percentage: true,
      company_share_percentage: true,
    },
  });

  // Serialise Decimals to strings for the client component
  const serialisedSetting = commissionSetting
    ? {
      broker_share_percentage: commissionSetting.broker_share_percentage.toString(),
      subcity_admin_share_percentage: commissionSetting.subcity_admin_share_percentage.toString(),
      city_admin_share_percentage: commissionSetting.city_admin_share_percentage.toString(),
      company_share_percentage: commissionSetting.company_share_percentage.toString(),
    }
    : null;

  const hasBroker =
    !NO_BROKER_SOURCES.has(listing.listing_source) && !!listing.local_broker_id;

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href={`/dashboard/listings/${resolved.listingId}/edit`}>
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Close Deal</h1>
          <p className="text-sm text-muted-foreground">{listing.title}</p>
        </div>
      </div>

      <div className="bg-card border border-border rounded-lg p-6">
        <DealClosedForm
          listing={listing}
          completedShowings={showings || []}
          commissionSetting={serialisedSetting}
          hasBroker={hasBroker}
        />
      </div>
    </div>
  );
}
