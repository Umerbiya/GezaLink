import Link from 'next/link';
import { ShieldCheck, ChevronRight, Clock } from 'lucide-react';

export default function SubmitSuccessPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-950 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-gray-900 shadow-2xl p-8 text-center animate-in zoom-in-95 fade-in duration-500">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/20 mb-6">
          <ShieldCheck className="h-10 w-10 text-emerald-400" />
        </div>
        
        <h1 className="text-3xl font-extrabold text-white">Listing Received!</h1>
        <p className="mt-3 text-lg text-gray-400">
          Your listing has been submitted and securely placed into the <span className="font-semibold text-white">Verification Queue</span>.
        </p>

        <div className="mt-8 rounded-xl bg-gray-800 p-6 text-left border border-white/5">
          <h2 className="flex items-center text-sm font-bold uppercase tracking-wide text-gray-300 mb-4">
            <Clock className="mr-2 h-4 w-4" /> Next Steps
          </h2>
          <ul className="space-y-4 text-sm text-gray-400">
            <li className="flex">
              <span className="mr-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-700 text-xs font-bold text-white">1</span>
              <span>Our compliance team will review your proof of ownership (Karta/Libre) against government registries.</span>
            </li>
            <li className="flex">
              <span className="mr-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-700 text-xs font-bold text-white">2</span>
              <span>We will verify your identity via phone call within the next 24 hours.</span>
            </li>
            <li className="flex">
              <span className="mr-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-700 text-xs font-bold text-white">3</span>
              <span>Once approved, your listing goes live instantly. You can choose to upgrade to Premium anytime!</span>
            </li>
          </ul>
        </div>

        <div className="mt-10 flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-transparent px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/5"
          >
            Return Home
          </Link>
          <Link
            href="/listings"
            className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-6 py-3 text-sm font-bold text-white shadow-md transition-colors hover:bg-indigo-500"
          >
            Explore Market <ChevronRight className="ml-2 h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}
