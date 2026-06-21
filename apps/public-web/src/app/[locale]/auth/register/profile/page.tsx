'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createOwnerProfile } from '@kiraylink/api/public/owner-auth';
import { CheckCircle } from 'lucide-react';

export default function RegisterProfilePage() {
  const [fullName, setFullName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (fullName.trim().length < 3) {
      setError('Please enter your full legal name.');
      return;
    }

    setIsLoading(true);

    try {
      const res = await createOwnerProfile({ fullName: fullName.trim() });
      if (res.error) {
        if (res.error === 'ROLE_CONFLICT') {
          setError('This phone number is already registered as a different role. Please sign in normally.');
        } else {
          setError(res.error);
        }
        setIsLoading(false);
        return;
      }

      router.push('/auth/register/identity');
    } catch (err: any) {
      setError(err.message || 'An error occurred during registration.');
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-8 shadow-sm border border-slate-100">
        <div>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
            <CheckCircle size={24} />
          </div>
          <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">
            Complete your profile
          </h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            Enter your legal name to continue
          </p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="fullName" className="block text-sm font-medium text-slate-700">
              Full Legal Name
            </label>
            <div className="mt-2">
              <input
                id="fullName"
                name="fullName"
                type="text"
                required
                className="block w-full rounded-xl border border-slate-300 py-3 px-4 text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 sm:text-sm outline-none"
                placeholder="Abebe Kebede"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Must match your official ID for verification.
            </p>
          </div>

          <button
            type="submit"
            disabled={isLoading || fullName.trim().length < 3}
            className="flex w-full justify-center rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {isLoading ? 'Saving...' : 'Continue'}
          </button>
        </form>
      </div>
    </div>
  );
}
