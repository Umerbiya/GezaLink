import { Metadata } from 'next';
import { Briefcase } from 'lucide-react';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Submit Requirement',
  description: 'Submit your property requirement to KirayLink',
};

export default function SubmitRequirementPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        
        <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/50 p-8 text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-indigo-50">
            <Briefcase size={28} className="text-indigo-600" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Submit a Property Requirement</h1>
          <p className="mt-3 text-slate-500">
            Can't find what you're looking for? Let our team know what you need and we will match you with the right property.
          </p>
          
          <div className="mt-8">
            <p className="text-sm font-medium text-slate-800 mb-4">
              This feature is coming soon. For now, please contact our support team.
            </p>
            <Link
              href="/"
              className="inline-flex rounded-full bg-slate-900 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 transition-colors"
            >
              Return Home
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
