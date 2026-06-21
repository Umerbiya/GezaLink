'use client';

import { useState, useTransition } from 'react';
import { Calendar, Loader2, X, CheckCircle2 } from 'lucide-react';
import { submitShowingRequest } from '@/src/app/[locale]/listings/actions';

interface ShowingRequestModalProps {
  listingId: string;
}

export function ShowingRequestModal({ listingId }: ShowingRequestModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  
  // Form State
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [globalError, setGlobalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setGlobalError(null);

    // Build the payload
    // HTML datetime-local inputs return a string without timezone like "2026-06-10T14:30"
    // We append Z or construct a proper ISO string for Zod.
    let isoDateTime = '';
    try {
      isoDateTime = new Date(scheduledAt).toISOString();
    } catch {
      setFieldErrors({ scheduledAt: ['Invalid date selection'] });
      return;
    }

    const payload = {
      listingId,
      fullName,
      phoneNumber,
      scheduledAt: isoDateTime,
    };

    startTransition(async () => {
      const response = await submitShowingRequest(payload);
      
      if (response.success) {
        setSuccessMessage(response.message || 'Request successfully received.');
      } else {
        if (response.errors) {
          setFieldErrors(response.errors);
        } else if (response.message) {
          setGlobalError(response.message);
        }
      }
    });
  };

  const closeModal = () => {
    setIsOpen(false);
    // Reset form after closing
    setTimeout(() => {
      setSuccessMessage(null);
      setFullName('');
      setPhoneNumber('');
      setScheduledAt('');
      setFieldErrors({});
      setGlobalError(null);
    }, 300);
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="w-full rounded-lg bg-indigo-600 px-4 py-4 text-center font-bold text-white shadow-lg transition-transform hover:-translate-y-0.5 hover:bg-indigo-500 hover:shadow-indigo-500/25 active:translate-y-0"
      >
        <Calendar className="mr-2 inline-block h-5 w-5" />
        Request Agent Showing
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4 sm:items-center backdrop-blur-sm transition-opacity">
          <div className="relative w-full max-w-md rounded-2xl bg-gray-950 border border-white/10 shadow-2xl p-6 sm:p-8 animate-in fade-in zoom-in-95 duration-200">
            {/* Close Button */}
            <button
              onClick={closeModal}
              className="absolute right-4 top-4 rounded-full p-2 text-gray-400 hover:bg-white/5 hover:text-white transition-colors"
            >
              <X size={20} />
            </button>

            {successMessage ? (
              // HIGH-TRUST CONFIRMATION STATE
              <div className="py-8 text-center animate-in slide-in-from-bottom-4 duration-300">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/20 mb-6">
                  <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                </div>
                <h3 className="text-2xl font-bold text-white mb-3">Request Received</h3>
                <p className="text-gray-400 leading-relaxed">
                  {successMessage}
                </p>
                <button
                  onClick={closeModal}
                  className="mt-8 w-full rounded-lg bg-gray-800 px-4 py-3 font-semibold text-white transition-colors hover:bg-gray-700"
                >
                  Return to Listing
                </button>
              </div>
            ) : (
              // FORM STATE
              <>
                <h3 className="text-xl font-bold text-white">Schedule a Showing</h3>
                <p className="mt-2 text-sm text-gray-400 mb-8">
                  A verified KirayLink agent will accompany you to view this premium listing securely.
                </p>

                {globalError && (
                  <div className="mb-6 rounded-lg bg-rose-500/10 border border-rose-500/20 p-4 text-sm text-rose-400">
                    {globalError}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      disabled={isPending}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Abebe Kebede"
                      className="block w-full rounded-lg border border-white/10 bg-gray-900 px-4 py-3 text-white placeholder-gray-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                    />
                    {fieldErrors.fullName && (
                      <p className="mt-1.5 text-xs text-rose-400">{fieldErrors.fullName[0]}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      required
                      disabled={isPending}
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="0911223344"
                      className="block w-full rounded-lg border border-white/10 bg-gray-900 px-4 py-3 text-white placeholder-gray-500 font-mono focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                    />
                    {fieldErrors.phoneNumber && (
                      <p className="mt-1.5 text-xs text-rose-400">{fieldErrors.phoneNumber[0]}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      Preferred Timeslot
                    </label>
                    <input
                      type="datetime-local"
                      required
                      disabled={isPending}
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      min={new Date().toISOString().slice(0, 16)}
                      className="block w-full rounded-lg border border-white/10 bg-gray-900 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 color-scheme-dark"
                      style={{ colorScheme: 'dark' }}
                    />
                    {fieldErrors.scheduledAt && (
                      <p className="mt-1.5 text-xs text-rose-400">{fieldErrors.scheduledAt[0]}</p>
                    )}
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isPending}
                      className="flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-4 text-center font-bold text-white shadow-md transition-colors hover:bg-indigo-500 disabled:opacity-70 disabled:cursor-not-allowed"
                    >
                      {isPending ? (
                        <>
                          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                          Submitting Request...
                        </>
                      ) : (
                        'Confirm Request'
                      )}
                    </button>
                  </div>
                  
                  <p className="text-center text-xs text-gray-500 mt-4">
                    By confirming, you agree to our terms of service and privacy policy.
                  </p>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
