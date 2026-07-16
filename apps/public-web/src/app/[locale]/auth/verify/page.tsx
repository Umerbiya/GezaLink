'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import { useTranslations } from 'next-intl';
import { requestOtpAction, verifyOtpAction } from '@Gezalink/api/public/auth';
import { runHistoricalAdoptionSync } from '@Gezalink/api/public/adoption-sync';

function VerifyOTPClient() {
  const [otp, setOtp] = useState<string[]>(Array(6).fill(''));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [countdown, setCountdown] = useState(60);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const router = useRouter();
  const searchParams = useSearchParams();
  const phone = searchParams.get('phone');
  const redirectParams = searchParams.get('redirect');

  const t = useTranslations();

  useEffect(() => {
    if (!phone) {
      router.replace('/auth/login');
    }
  }, [phone, router]);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (countdown > 0) {
      timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    }
    return () => clearTimeout(timer);
  }, [countdown]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>, index: number) => {
    const value = e.target.value;
    if (isNaN(Number(value))) return;

    const newOtp = [...otp];
    newOtp[index] = value.substring(value.length - 1);
    setOtp(newOtp);

    // Move to next input
    if (value !== '' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pastedData) return;

    const newOtp = [...otp];
    pastedData.split('').forEach((char, i) => {
      newOtp[i] = char;
    });
    setOtp(newOtp);

    const focusIndex = Math.min(pastedData.length, 5);
    inputRefs.current[focusIndex]?.focus();
  };

  const handleResend = async () => {
    if (countdown > 0 || !phone) return;

    setError('');
    setIsLoading(true);

    try {
      const result = await requestOtpAction(phone);

      if (!result.success) throw new Error(result.error);

      setCountdown(60);
      setOtp(Array(6).fill(''));
      inputRefs.current[0]?.focus();
    } catch (err: any) {
      setError(err.message || 'Failed to resend OTP.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = otp.join('');
    if (token.length !== 6 || !phone) return;

    setError('');
    setIsLoading(true);

    try {
      const result = await verifyOtpAction(phone, token);

      if (!result.success) throw new Error(result.error);

      // Verify page still needs to fetch profile from Supabase to redirect.
      // After verifyOtpAction on server, the session cookie is set. We can fetch using browser client.
      const supabase = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
      );

      // Check if profile exists (We query the user directly, but we can't easily query profiles table unless RLS allows it.
      // But we can call a server action or just fetch the user's role).
      // Wait, let's just query profiles since they are authenticated now.
      const { data: profile } = await supabase
        .from('profiles')
        .select('id, role, is_owner')
        .eq('id', result.user?.id)
        .single();

      // §2.6.5 Historical Adoption Sync — backfill any guest leads/showings
      // that were submitted before this tenant authenticated. Fire-and-forget:
      // we don't await the result so it doesn't delay the redirect.
      runHistoricalAdoptionSync().catch(() => {/* non-fatal */ });

      const registrationRole = searchParams.get('registration_role');

      if (profile) {
        // Owning/listing is a capability layered on top of `tenant`, not a distinct
        // role — any existing profile is a valid target for owner registration.
        // (No other registration_role values exist today; this guard is now a no-op
        // but kept for defence if one is ever introduced.)
        if (registrationRole && registrationRole !== 'direct_owner' && profile.role !== registrationRole) {
          setError('This phone is already registered as a different role. Please sign in.');
          setIsLoading(false);
          return;
        }

        if (profile.role === 'local_broker') {
          router.push('/broker/dashboard');
          router.refresh();
        } else if (registrationRole === 'direct_owner' && !profile.is_owner) {
          // Existing tenant becoming an owner for the first time — still needs the
          // name-capture step, which is what actually grants owner capability.
          router.push('/auth/register/profile');
        } else if (registrationRole === 'direct_owner') {
          router.push('/owner/listings');
          router.refresh();
        } else {
          router.push(redirectParams || '/');
          router.refresh();
        }
      } else {
        // New user
        if (registrationRole === 'direct_owner') {
          router.push('/auth/register/profile');
        } else {
          const redirectQuery = redirectParams ? `?redirect=${encodeURIComponent(redirectParams)}` : '';
          router.push(`/auth/complete-profile${redirectQuery}`);
        }
      }
    } catch (err: any) {
      setError(err.message || 'Invalid code. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!phone) return null;

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-8 shadow-sm border border-slate-100">
        <div>
          <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">
            Verify your phone
          </h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            We sent a 6-digit code to <span className="font-bold text-slate-900">{phone}</span>
          </p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div id="otp-error" role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-center gap-3">
            {otp.map((digit, index) => (
              <input
                key={index}
                ref={(el) => { inputRefs.current[index] = el; }}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                onChange={(e) => handleChange(e, index)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                onPaste={handlePaste}
                aria-describedby={error ? "otp-error" : undefined}
                className="w-12 h-14 rounded-xl border border-slate-300 bg-white text-center text-xl font-bold text-slate-900 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 outline-none transition-all shadow-sm"
              />
            ))}
          </div>

          <button
            type="submit"
            disabled={isLoading || otp.join('').length !== 6}
            className="flex w-full justify-center rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {isLoading ? 'Verifying...' : 'Verify Code'}
          </button>

          <div className="text-center">
            <button
              type="button"
              onClick={handleResend}
              disabled={countdown > 0 || isLoading}
              aria-live="polite"
              className="text-sm font-semibold text-indigo-600 hover:text-indigo-500 disabled:text-slate-400 disabled:hover:text-slate-400 transition-colors"
            >
              {countdown > 0 ? `Resend code in ${countdown}s` : 'Resend OTP'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<div className="flex min-h-[70vh] items-center justify-center">Loading...</div>}>
      <VerifyOTPClient />
    </Suspense>
  );
}
