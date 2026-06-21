import { redirect } from 'next/navigation';
import { getTenantProfile } from '@kiraylink/api/public/tenant-account';
import { ShieldCheck, User } from 'lucide-react';

export default async function AccountPage({ params }: { params: { locale: string } }) {
  const { data: profile, error } = await getTenantProfile();

  if (error || !profile) {
    redirect(`/${params.locale}/auth/login`);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
      
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-slate-50 px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900">Profile Overview</h2>
        </div>
        <div className="p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
              <User size={32} />
            </div>
            <div>
              <h3 className="text-xl font-bold text-slate-900">{profile.full_name}</h3>
              <p className="mt-1 text-slate-500">{profile.phone_number}</p>
              <div className="mt-3 flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  profile.identity_verification_status === 'verified' 
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}>
                  <ShieldCheck size={14} /> 
                  {profile.identity_verification_status === 'verified' ? 'Identity Verified' : 'Unverified Identity'}
                </span>
                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                  Tenant
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
