'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { requestOtpAction } from '@kiraylink/api/public/auth';

export default function LoginPage() {
  const [phone, setPhone] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // Validate Ethiopian phone number (starts with 9 or 7, 9 digits total)
    const phoneRegex = /^[79]\d{8}$/;
    if (!phoneRegex.test(phone)) {
      setError('Please enter a valid Ethiopian phone number starting with 9 or 7');
      return;
    }

    setIsLoading(true);
    const fullPhoneNumber = `+251${phone}`;

    try {
      const result = await requestOtpAction(fullPhoneNumber);

      if (!result.success) throw new Error(result.error);

      const encodedPhone = encodeURIComponent(fullPhoneNumber);
      const searchParams = new URLSearchParams(window.location.search);
      const redirect = searchParams.get('redirect');
      const redirectQuery = redirect ? `&redirect=${encodeURIComponent(redirect)}` : '';
      
      router.push(`/auth/verify?phone=${encodedPhone}${redirectQuery}`);
    } catch (err: any) {
      setError(err.message || 'Failed to send OTP. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-8 shadow-sm border border-slate-100">
        <div>
          <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">
            Welcome to KirayLink
          </h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            Enter your phone number to sign in or create an account
          </p>
        </div>
        
        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}
          
          <div>
            <label htmlFor="phone" className="block text-sm font-medium text-slate-700">
              Phone Number
            </label>
            <div className="mt-2 flex rounded-md shadow-sm border border-slate-300 focus-within:border-indigo-600 focus-within:ring-1 focus-within:ring-indigo-600 overflow-hidden bg-white">
              <span className="inline-flex items-center px-4 border-r border-slate-200 bg-slate-50 text-slate-500 sm:text-sm font-semibold">
                +251
              </span>
              <input
                id="phone"
                name="phone"
                type="tel"
                required
                className="block w-full border-0 py-3 pl-3 text-slate-900 placeholder:text-slate-400 focus:ring-0 sm:text-sm outline-none"
                placeholder="911 234 567"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
                maxLength={9}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500">
              We&apos;ll send you a one-time password (OTP) via SMS.
            </p>
          </div>

          <button
            type="submit"
            disabled={isLoading || phone.length !== 9}
            className="flex w-full justify-center rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {isLoading ? 'Sending OTP...' : 'Send OTP'}
          </button>
        </form>
      </div>
    </div>
  );
}
