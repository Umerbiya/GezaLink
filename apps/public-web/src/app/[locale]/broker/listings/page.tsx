import { getBrokerListings } from '@kiraylink/api/public/broker';
import Link from 'next/link';
import { Plus, Edit2, ExternalLink, Shield, Image as ImageIcon, Zap } from 'lucide-react';
import { computeLifecycleStatus } from '@/src/lib/listing-lifecycle';
import { RenewButton } from '@/src/components/owner/renew-button';

export default async function BrokerListingsPage() {
  const { data: listings, error } = await getBrokerListings();

  if (error) {
    return <div className="p-8 text-center text-red-500">Error loading listings.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Listings</h1>
          <p className="mt-1 text-sm text-slate-500">Manage your active properties and add new ones.</p>
        </div>
        <Link
          href="/broker/listings/new"
          className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-colors whitespace-nowrap"
        >
          <Plus size={18} />
          Create New Listing
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        {listings && listings.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Title</th>
                  <th className="px-6 py-4">Lifecycle</th>
                  <th className="px-6 py-4">Tier</th>
                  <th className="px-6 py-4">Price</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {listings.map((listing) => {
                  const lifecycle = computeLifecycleStatus(listing);
                  return (
                    <tr key={listing.id} className={`hover:bg-slate-50 border-l-4 ${lifecycle.borderColorClass || 'border-l-transparent'}`}>
                      <td className="px-6 py-4 font-medium text-slate-900">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            {listing.title || 'Untitled Listing'}
                            {listing.is_boosted && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700">
                                <Zap size={10} fill="currentColor" /> Featured
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col gap-1">
                          <span className={`inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${lifecycle.colorClass}`}>
                            {lifecycle.label}
                          </span>
                          {lifecycle.sublabel && (
                            <span className="text-xs text-slate-500">{lifecycle.sublabel}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          listing.listing_tier === 'tier_2_premium' ? 'bg-indigo-100 text-indigo-700 border border-indigo-200' : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}>
                          {listing.listing_tier === 'tier_2_premium' ? 'Premium' : 'Free'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-slate-500">
                        {listing.price.toString()} ETB
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-3">
                          {lifecycle.showRenew && (
                            <RenewButton listingId={listing.id} listingTitle={listing.title || 'this listing'} />
                          )}
                          {listing.status === 'active' && (
                            <>
                              <Link href={`/listings/${listing.id}`} target="_blank" className="text-slate-400 hover:text-indigo-600 transition-colors" title="View on site">
                                <ExternalLink size={18} />
                              </Link>
                              <Link href={`/broker/listings/${listing.id}/boost`} className="text-slate-400 hover:text-amber-500 transition-colors" title="Boost listing">
                                <Zap size={18} />
                              </Link>
                            </>
                          )}
                          <Link href={`/broker/listings/${listing.id}/verify`} className="text-slate-400 hover:text-indigo-600 transition-colors" title="Verify Ownership">
                            <Shield size={18} />
                          </Link>
                          <Link href={`/broker/listings/${listing.id}/media`} className="text-slate-400 hover:text-indigo-600 transition-colors" title="Manage Photos">
                            <ImageIcon size={18} />
                          </Link>
                          <Link href={`/broker/listings/${listing.id}`} className="text-slate-400 hover:text-indigo-600 transition-colors" title="Edit">
                            <Edit2 size={18} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
              <Plus className="h-6 w-6 text-slate-400" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">No listings</h3>
            <p className="mt-1 text-sm text-slate-500">Get started by creating a new property listing.</p>
          </div>
        )}
      </div>
    </div>
  );
}
