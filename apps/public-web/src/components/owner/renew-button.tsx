'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { renewListing } from '@kiraylink/api/public/owner-lifecycle';
import { RefreshCw, Loader2, X } from 'lucide-react';

interface RenewButtonProps {
  listingId: string;
  listingTitle: string;
}

export function RenewButton({ listingId, listingTitle }: RenewButtonProps) {
  const [showModal, setShowModal] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleRenew = async () => {
    setIsRenewing(true);
    setError('');
    try {
      const res = await renewListing(listingId);
      if (res.error) throw new Error(res.error);
      setSuccess(true);
      setTimeout(() => {
        setShowModal(false);
        setSuccess(false);
        router.refresh();
      }, 1800);
    } catch (err: any) {
      setError(err.message || 'Renewal failed. Please try again.');
    } finally {
      setIsRenewing(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setShowModal(true)}
        className="flex items-center gap-1.5 rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-200 transition-colors"
        title="Renew Listing"
      >
        <RefreshCw size={13} />
        Renew
      </button>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-6 relative">
            <button
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700"
            >
              <X size={20} />
            </button>

            {success ? (
              <div className="text-center py-4">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
                  <RefreshCw size={28} className="text-emerald-600" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">Listing Renewed!</h3>
                <p className="text-sm text-slate-500 mt-1">Next renewal due in 30 days.</p>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 rounded-full bg-emerald-100 p-3">
                    <RefreshCw size={22} className="text-emerald-600" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">Renew Listing?</h3>
                    <p className="text-sm text-slate-500 mt-1">
                      Renew <span className="font-semibold text-slate-700">&ldquo;{listingTitle}&rdquo;</span> for another 30 days? Your listing will be restored to its original position in search results.
                    </p>
                  </div>
                </div>

                {error && (
                  <div className="mt-4 rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700">
                    {error}
                  </div>
                )}

                <div className="mt-6 flex gap-3">
                  <button
                    onClick={() => setShowModal(false)}
                    className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleRenew}
                    disabled={isRenewing}
                    className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                  >
                    {isRenewing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
                    {isRenewing ? 'Renewing...' : 'Confirm Renewal'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
