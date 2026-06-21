import { getOwnerListing } from '@kiraylink/api/public/owner-listings';
import { getBoostStatus } from '@kiraylink/api/public/owner-lifecycle';
import { BoostRequestForm } from '@/src/components/owner/boost-request-form';
import { notFound, redirect } from 'next/navigation';
import { ChevronLeft, Zap, Star, Clock } from 'lucide-react';
import Link from 'next/link';
function differenceInDays(a: Date, b: Date): number {
  return Math.floor((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}

export default async function BoostPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;

  const { data: listing, error: listingError } = await getOwnerListing(resolvedParams.id);
  if (listingError === 'NOT_FOUND' || !listing) notFound();
  if (listingError === 'UNAUTHENTICATED') redirect('/auth/login');

  const { data: boostData, error: boostError } = await getBoostStatus(resolvedParams.id);

  const isActive = listing.status === 'active';

  return (
    <div className="max-w-2xl mx-auto space-y-8 py-6">
      <div className="flex items-center gap-4">
        <Link href={`/owner/listings/${resolvedParams.id}`} className="text-slate-400 hover:text-slate-900 transition-colors">
          <ChevronLeft size={24} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Zap className="text-amber-500" size={22} />
            Boost Listing
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">{listing.title}</p>
        </div>
      </div>

      {/* Current Boost Status */}
      {boostData && (
        <>
          {boostData.is_boosted && listing.boosted_at && (
            <div className="rounded-2xl bg-gradient-to-br from-amber-50 to-yellow-50 border border-amber-300 p-5 flex items-start gap-4">
              <div className="rounded-full bg-amber-100 p-2.5">
                <Star size={22} className="text-amber-600" fill="currentColor" />
              </div>
              <div>
                <p className="text-sm font-bold text-amber-900">Active Boost — Featured Listing</p>
                <p className="text-sm text-amber-700 mt-0.5">
                  Your listing is featured on the homepage and top of search results.
                  {listing.boosted_at && (
                    <span className="font-semibold"> Boosted {differenceInDays(new Date(), new Date(listing.boosted_at))} days ago.</span>
                  )}
                </p>
              </div>
            </div>
          )}

          {boostData.pending_request && !boostData.is_boosted && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 flex items-start gap-4">
              <div className="rounded-full bg-amber-100 p-2.5">
                <Clock size={22} className="text-amber-600" />
              </div>
              <div>
                <p className="text-sm font-bold text-amber-900">Boost Pending Activation</p>
                <p className="text-sm text-amber-700 mt-0.5">
                  Your {boostData.pending_request.duration_days}-day boost request is under review.
                  Admin will activate it within 24 hours.
                </p>
              </div>
            </div>
          )}

          {boostData.last_expired && !boostData.is_boosted && !boostData.pending_request && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-600">
              <span className="font-semibold text-slate-700">Previous boost expired </span>
              {boostData.last_expired.expires_at ? (
                `${differenceInDays(new Date(), new Date(boostData.last_expired.expires_at))} days ago.`
              ) : 'recently.'}
              {' '}Request a new boost below to regain featured placement.
            </div>
          )}
        </>
      )}

      {/* Boost Form / Request */}
      {isActive ? (
        <BoostRequestForm
          listingId={resolvedParams.id}
          listingTitle={listing.title}
          hasPendingBoost={!!(boostData?.pending_request && !boostData?.is_boosted)}
        />
      ) : (
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-8 text-center">
          <Zap size={32} className="text-slate-300 mx-auto mb-3" />
          <h3 className="font-bold text-slate-700">Boost not available</h3>
          <p className="text-sm text-slate-500 mt-1">
            You can only boost a listing that is currently <strong>Active</strong>. 
            Your listing status is: <span className="font-semibold capitalize">{listing.status.replace(/_/g, ' ')}</span>.
          </p>
        </div>
      )}
    </div>
  );
}
