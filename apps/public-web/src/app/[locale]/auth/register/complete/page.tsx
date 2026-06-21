'use client';

import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';

export default function RegistrationCompletePage() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-10 shadow-sm border border-slate-100 text-center">
        <div className="flex justify-center">
          <div className="rounded-full bg-emerald-100 p-3 text-emerald-600">
            <CheckCircle2 size={48} />
          </div>
        </div>
        
        <div>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Registration Complete
          </h2>
          <p className="mt-4 text-sm text-slate-500 leading-relaxed">
            Welcome to KirayLink! Your identity is under review. You can start creating listings right away, but Tier 2 premium listings require verification approval.
          </p>
        </div>

        <div className="pt-4">
          <Link
            href="/owner/listings"
            className="flex w-full justify-center rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-all"
          >
            Go to Owner Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
