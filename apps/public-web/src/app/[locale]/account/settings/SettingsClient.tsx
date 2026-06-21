'use client';

import { useState } from 'react';
import { updateTenantProfile, requestAccountDeletion } from '@kiraylink/api/public/tenant-account';
import { ShieldCheck, Upload, AlertTriangle, Loader2 } from 'lucide-react';

interface Profile {
  id: string;
  full_name: string;
  phone_number: string;
  identity_verification_status: string;
}

export function SettingsClient({ profile }: { profile: Profile }) {
  const [fullName, setFullName] = useState(profile.full_name);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string, type: 'success' | 'error' } | null>(null);

  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setMessage(null);

    const res = await updateTenantProfile(profile.id, fullName);
    setIsSaving(false);

    if (res.error) {
      setMessage({ text: res.error, type: 'error' });
    } else {
      setMessage({ text: 'Profile updated successfully.', type: 'success' });
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    const res = await requestAccountDeletion(profile.id);
    setIsDeleting(false);

    if (res.error) {
      alert(`Failed to delete account: ${res.error}`);
      setDeleteStep(0);
    } else {
      // Force logout by redirecting to an endpoint or clearing session
      window.location.href = '/auth/logout';
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Basic Info Form */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-slate-50 px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900">Personal Information</h2>
        </div>
        <div className="p-6">
          <form onSubmit={handleSave} className="space-y-4 max-w-md">
            {message && (
              <div className={`rounded-lg p-3 text-sm ${message.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                {message.text}
              </div>
            )}
            
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-4 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                required
              />
            </div>
            
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Phone Number</label>
              <input
                type="text"
                value={profile.phone_number}
                disabled
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-500 cursor-not-allowed"
              />
              <p className="mt-1 text-xs text-slate-500">Contact support to change your phone number.</p>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isSaving || fullName.trim() === profile.full_name}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
              >
                {isSaving && <Loader2 size={16} className="animate-spin" />}
                Save Changes
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Identity Verification */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-slate-50 px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900">Identity Verification</h2>
        </div>
        <div className="p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  profile.identity_verification_status === 'verified' 
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}>
                  <ShieldCheck size={14} /> 
                  {profile.identity_verification_status === 'verified' ? 'Verified' : 'Unverified'}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-600 max-w-lg">
                Verify your identity by uploading a valid national ID. This is required if you ever plan to list a property (Tier 2 access).
              </p>
            </div>
            
            {profile.identity_verification_status !== 'verified' && (
              <button
                type="button"
                onClick={() => alert("Document upload flow coming soon.")}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
              >
                <Upload size={16} /> Upload ID
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Account Deletion */}
      <div className="rounded-2xl border border-rose-200 bg-rose-50 shadow-sm">
        <div className="border-b border-rose-200/60 bg-rose-50/50 px-6 py-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-rose-900">
            <AlertTriangle size={20} /> Danger Zone
          </h2>
        </div>
        <div className="p-6">
          <h3 className="text-sm font-bold text-rose-900">Delete Account</h3>
          <p className="mt-1 text-sm text-rose-700 max-w-2xl">
            Permanently delete your account and anonymize your personal data. This action cannot be undone.
          </p>
          
          <div className="mt-4">
            {deleteStep === 0 && (
              <button
                onClick={() => setDeleteStep(1)}
                className="inline-flex items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition-colors hover:bg-rose-700"
              >
                Delete my account
              </button>
            )}

            {deleteStep === 1 && (
              <div className="rounded-lg bg-white p-4 shadow-sm max-w-md">
                <p className="text-sm font-medium text-slate-900">Are you absolutely sure?</p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    onClick={() => setDeleteStep(0)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => setDeleteStep(2)}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-rose-700"
                  >
                    Yes, proceed
                  </button>
                </div>
              </div>
            )}

            {deleteStep === 2 && (
              <div className="rounded-lg bg-white p-4 shadow-sm max-w-md border-l-4 border-rose-600">
                <p className="text-sm font-bold text-slate-900">Final Confirmation</p>
                <p className="mt-1 text-xs text-slate-500">This will immediately log you out and anonymize your data.</p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    onClick={() => setDeleteStep(0)}
                    disabled={isDeleting}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDelete}
                    disabled={isDeleting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {isDeleting && <Loader2 size={14} className="animate-spin" />}
                    Confirm Deletion
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

    </div>
  );
}
