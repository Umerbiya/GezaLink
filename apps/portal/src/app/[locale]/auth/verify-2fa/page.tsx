'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, Loader2, Mail, ArrowLeft } from 'lucide-react';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

/**
 * Portal login — factor 2 of 2 (pr.web-portal §6.7). The user reaches here after
 * their password (factor 1) is verified; entering the emailed code establishes
 * the session via /api/auth/verify-2fa. Resend is issued client-side through
 * Supabase (which enforces its own email rate limits).
 */
function Verify2faForm() {
  // Email arrives as a query param from the login step.
  const email = useSearchParams().get('email') ?? '';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState(RESEND_SECONDS);
  const inputRef = useRef<HTMLInputElement>(null);

  // Resend cooldown.
  useEffect(() => {
    if (countdown <= 0) return;
    const id = setInterval(() => setCountdown((c) => (c <= 1 ? 0 : c - 1)), 1000);
    return () => clearInterval(id);
  }, [countdown]);

  const submit = async (value: string) => {
    if (value.length < CODE_LENGTH) {
      setError('Enter the 6-digit code we emailed you.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('email', email);
      formData.append('token', value);
      const res = await fetch('/api/auth/verify-2fa', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Verification failed. Please try again.');
        setCode('');
        setLoading(false);
        return;
      }
      // Session established → hard redirect so middleware picks up the cookies.
      window.location.replace('/admin');
    } catch {
      setError('A network error occurred. Please check your connection and try again.');
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (countdown > 0 || !email) return;
    setError('');
    // Server-side, via /api/auth/resend-2fa — see that route's header. The
    // browser must not be able to reach a code-sending endpoint that can also
    // create an account, which is what calling the auth client directly here
    // would expose.
    const body = new FormData();
    body.set('email', email);
    try {
      const res = await fetch('/api/auth/resend-2fa', { method: 'POST', body });
      if (!res.ok) {
        setError('Could not resend the code. Please wait a moment and try again.');
        return;
      }
    } catch {
      setError('A network error occurred. Please check your connection and try again.');
      return;
    }
    setCountdown(RESEND_SECONDS);
  };

  return (
    <div>
      <div className="mb-8">
        <Link
          href="/auth/login"
          className="mb-6 inline-flex items-center gap-1.5 text-sm text-slate-400 transition-colors hover:text-slate-200"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to sign in
        </Link>
        <h2 className="text-2xl font-bold tracking-tight text-slate-100">Verify it&apos;s you</h2>
        <p className="mt-1.5 flex items-center gap-1.5 text-sm text-slate-400">
          <Mail className="size-4 shrink-0" aria-hidden />
          We emailed a {CODE_LENGTH}-digit code{email ? <> to <span className="font-medium text-slate-300">{email}</span></> : null}.
        </p>
      </div>

      <div className="space-y-1.5">
        {/* Hidden real input drives a row of 6 display boxes. */}
        <button
          type="button"
          onClick={() => inputRef.current?.focus()}
          className="flex w-full justify-between gap-2"
          aria-label="Enter verification code"
        >
          {Array.from({ length: CODE_LENGTH }).map((_, i) => (
            <div
              key={i}
              className={`flex h-14 flex-1 items-center justify-center rounded-lg border text-2xl font-bold text-slate-100 ${
                i === code.length ? 'border-indigo-500' : error ? 'border-red-500/60' : 'border-slate-700'
              } bg-slate-900/50`}
            >
              {code[i] ?? ''}
            </div>
          ))}
        </button>
        <input
          ref={inputRef}
          value={code}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH);
            setCode(next);
            if (next.length === CODE_LENGTH) void submit(next);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE_LENGTH}
          autoFocus
          className="absolute h-0 w-0 opacity-0"
          aria-label="Verification code"
        />
      </div>

      {error ? (
        <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs font-medium text-red-400">
          <AlertCircle className="size-3 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => void submit(code)}
        disabled={loading || code.length < CODE_LENGTH}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {loading ? 'Verifying…' : 'Verify & continue'}
      </button>

      <button
        type="button"
        onClick={() => void handleResend()}
        disabled={countdown > 0}
        className="mt-4 w-full text-center text-sm text-slate-400 transition-colors enabled:hover:text-indigo-400 disabled:cursor-not-allowed"
      >
        {countdown > 0 ? `Resend code in ${countdown}s` : 'Resend code'}
      </button>
    </div>
  );
}

export default function Verify2faPage() {
  // useSearchParams requires a Suspense boundary during prerender.
  return (
    <Suspense fallback={null}>
      <Verify2faForm />
    </Suspense>
  );
}
