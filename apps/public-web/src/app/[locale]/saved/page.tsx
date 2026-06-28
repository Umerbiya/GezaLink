import { Metadata } from 'next';
import { Heart } from 'lucide-react';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Saved Homes',
  description: 'View your saved KirayLink listings',
};

export default function SavedPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <h1 className="text-3xl font-extrabold text-slate-900 mb-8">Saved Homes</h1>
        
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white py-20 text-center px-6">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-indigo-50">
            <Heart size={28} className="text-indigo-300" />
          </div>
          <h3 className="text-base font-bold text-slate-800">No saved homes yet</h3>
          <p className="mt-1.5 max-w-xs text-sm text-slate-500">
            When you find a property you love, save it to view it here later.
          </p>
          <Link
            href="/listings"
            className="mt-6 rounded-full bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
          >
            Browse Listings
          </Link>
        </div>
      </div>
    </div>
  );
}
