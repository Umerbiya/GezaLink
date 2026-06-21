'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { requestBoost } from '@kiraylink/api/public/owner-lifecycle';
import { Loader2, Zap, Check } from 'lucide-react';

const BOOST_OPTIONS = [
  { days: 7,  label: '7 Days',  description: 'Quick boost for fast turnaround', price: 'Free (Admin Activated)' },
  { days: 14, label: '14 Days', description: 'Best for properties still on market', price: 'Free (Admin Activated)' },
  { days: 30, label: '30 Days', description: 'Maximum visibility for premium listings', price: 'Free (Admin Activated)' },
];

export function BoostRequestForm({ listingId, listingTitle, hasPendingBoost }: {
  listingId: string;
  listingTitle: string;
  hasPendingBoost: boolean;
}) {
  const [selectedDays, setSelectedDays] = useState<number>(7);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  if (hasPendingBoost) {
    return (
      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100">
          <Zap size={24} className="text-amber-600" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">Boost Requested</h3>
        <p className="text-sm text-slate-600 mt-2">
          Your boost request is pending admin activation. Typically activated within 24 hours.
        </p>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError('');
    try {
      const res = await requestBoost(listingId, selectedDays);
      if (res.error) {
        if (res.error === 'BOOST_ALREADY_PENDING') throw new Error('A boost request is already pending for this listing.');
        if (res.error === 'LISTING_NOT_ACTIVE') throw new Error('You can only boost an active listing.');
        throw new Error(res.error);
      }
      setSubmitted(true);
      setTimeout(() => router.refresh(), 1500);
    } catch (err: any) {
      setError(err.message || 'Failed to submit boost request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-8 text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
          <Check size={28} className="text-emerald-600" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">Boost Requested!</h3>
        <p className="text-sm text-slate-600 mt-2">
          Admin will activate your {selectedDays}-day boost within 24 hours.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="rounded-2xl bg-gradient-to-br from-indigo-50 to-purple-50 border border-indigo-200 p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-full bg-indigo-100 p-2">
            <Zap size={20} className="text-indigo-600" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900">What is a Boost?</h3>
            <p className="text-sm text-slate-600 mt-1">
              Your listing appears at the <strong>top of search results</strong> and in the <strong>Homepage Featured section</strong> for the selected duration — guaranteed maximum visibility.
            </p>
          </div>
        </div>
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-700 mb-3">Select boost duration</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {BOOST_OPTIONS.map((opt) => (
            <button
              key={opt.days}
              type="button"
              onClick={() => setSelectedDays(opt.days)}
              className={`relative rounded-xl border-2 p-4 text-left transition-all ${
                selectedDays === opt.days
                  ? 'border-indigo-600 bg-indigo-50 shadow-md'
                  : 'border-slate-200 bg-white hover:border-indigo-300'
              }`}
            >
              {selectedDays === opt.days && (
                <div className="absolute top-3 right-3 rounded-full bg-indigo-600 p-0.5">
                  <Check size={12} className="text-white" />
                </div>
              )}
              <p className="text-lg font-extrabold text-slate-900">{opt.label}</p>
              <p className="text-xs text-slate-500 mt-1">{opt.description}</p>
              <p className="text-xs font-semibold text-indigo-600 mt-2">{opt.price}</p>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-all"
      >
        {isSubmitting ? (
          <><Loader2 size={18} className="animate-spin" /> Requesting Boost...</>
        ) : (
          <><Zap size={18} /> Request {selectedDays}-Day Boost</>
        )}
      </button>
    </form>
  );
}
