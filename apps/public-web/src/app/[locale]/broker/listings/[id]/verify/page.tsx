import { getVerificationStatus } from '@kiraylink/api/public/owner-verification';
import { VerificationUpload } from '@/src/components/owner/verification-upload';
import { notFound, redirect } from 'next/navigation';
import { CheckCircle2, Clock, XCircle, FileText, ChevronLeft } from 'lucide-react';
import Link from 'next/link';

export default async function OwnerVerificationPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  const { data, error } = await getVerificationStatus(resolvedParams.id);

  if (error === 'NOT_FOUND' || !data) {
    notFound();
  }

  if (error === 'UNAUTHENTICATED') {
    redirect('/auth/login');
  }

  if (error) {
    return <div className="p-8 text-center text-red-500">Error loading verification status.</div>;
  }

  const { currentStatus, history } = data;

  return (
    <div className="max-w-4xl mx-auto space-y-8 py-6">
      <div className="flex items-center gap-4">
        <Link href="/broker/listings" className="text-slate-400 hover:text-slate-900 transition-colors">
          <ChevronLeft size={24} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ownership Verification</h1>
          <p className="text-sm text-slate-500 mt-1">Upload and track your property ownership documents</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-8">
          {/* Status Display */}
          <div className={`rounded-2xl p-6 border ${
            currentStatus === 'verified' ? 'bg-emerald-50 border-emerald-200' :
            currentStatus === 'rejected' ? 'bg-rose-50 border-rose-200' :
            currentStatus === 'pending' ? 'bg-amber-50 border-amber-200' :
            'bg-slate-50 border-slate-200'
          }`}>
            <div className="flex items-start gap-4">
              <div className={`mt-1 p-2 rounded-full ${
                currentStatus === 'verified' ? 'bg-emerald-100 text-emerald-600' :
                currentStatus === 'rejected' ? 'bg-rose-100 text-rose-600' :
                currentStatus === 'pending' ? 'bg-amber-100 text-amber-600' :
                'bg-slate-200 text-slate-600'
              }`}>
                {currentStatus === 'verified' && <CheckCircle2 size={24} />}
                {currentStatus === 'rejected' && <XCircle size={24} />}
                {currentStatus === 'pending' && <Clock size={24} />}
                {currentStatus === 'unverified' && <FileText size={24} />}
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 capitalize">
                  {currentStatus}
                </h2>
                <div className="mt-2 text-sm">
                  {currentStatus === 'verified' && (
                    <p className="text-emerald-800">Your ownership has been successfully verified. Your listing can now receive Tier 2 Premium upgrades and direct contacts.</p>
                  )}
                  {currentStatus === 'pending' && (
                    <p className="text-amber-800">Your document is currently under review by our administrators. Typical response time is 1-2 business days.</p>
                  )}
                  {currentStatus === 'rejected' && (
                    <div className="space-y-2">
                      <p className="text-rose-800">Your previous submission was rejected. Please review the reason below and submit a new document.</p>
                      {history.find(h => h.status === 'rejected')?.rejection_reason && (
                        <div className="bg-white/50 rounded p-3 text-rose-900 font-medium">
                          Reason: {history.find(h => h.status === 'rejected')?.rejection_reason}
                        </div>
                      )}
                    </div>
                  )}
                  {currentStatus === 'unverified' && (
                    <p className="text-slate-600">You have not submitted any ownership documents yet. Upload a Karta Certificate or Title Deed below.</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Document Upload */}
          {currentStatus !== 'verified' && currentStatus !== 'pending' && (
            <VerificationUpload listingId={resolvedParams.id} />
          )}

          {/* History */}
          {history.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
              <h3 className="text-lg font-bold text-slate-900 mb-6">Submission History</h3>
              <div className="space-y-6">
                {history.map((record: any) => (
                  <div key={record.id} className="relative flex gap-4">
                    <div className="absolute left-3 top-8 -bottom-6 w-px bg-slate-200 last:hidden"></div>
                    <div className="relative mt-1">
                      <div className={`h-6 w-6 rounded-full border-4 border-white flex items-center justify-center ${
                        record.status === 'verified' ? 'bg-emerald-500' :
                        record.status === 'rejected' ? 'bg-rose-500' :
                        'bg-amber-500'
                      }`}></div>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 capitalize">{record.status}</p>
                      <p className="text-xs text-slate-500 mt-0.5">Submitted: {new Date(record.submitted_at).toLocaleDateString()}</p>
                      {record.rejection_reason && (
                        <p className="text-sm text-rose-600 mt-2 bg-rose-50 p-2 rounded-lg">
                          {record.rejection_reason}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <div className="bg-slate-50 rounded-2xl border border-slate-200 p-6">
            <h3 className="font-bold text-slate-900 mb-2">Why verify?</h3>
            <ul className="space-y-3 text-sm text-slate-600">
              <li className="flex items-start gap-2">
                <CheckCircle2 size={16} className="text-emerald-500 mt-0.5 shrink-0" />
                <span>Unlock Tier 2 Premium listings for maximum visibility</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 size={16} className="text-emerald-500 mt-0.5 shrink-0" />
                <span>Get the "Verified Owner" trust badge on your profile</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 size={16} className="text-emerald-500 mt-0.5 shrink-0" />
                <span>Receive direct contact requests from verified tenants</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
