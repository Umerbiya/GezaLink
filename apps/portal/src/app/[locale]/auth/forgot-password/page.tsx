'use client';

import React, { useState, useCallback } from 'react';
import Link from 'next/link';
import { Mail, Loader2, AlertCircle, CheckCircle2, ArrowLeft, Send } from 'lucide-react';
import { createBrowserClient } from '@supabase/ssr';

// ── Validation ───────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmail(email: string): string | undefined {
  if (!email.trim()) return 'Email address is required.';
  if (!EMAIL_RE.test(email)) return 'Please enter a valid email address.';
  return undefined;
}

// ── Sub-components ──────────────────────────────────────────────────────────

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mt-1.5 flex items-center gap-1.5 text-xs font-medium"
      style={{ color: 'hsl(0 80% 65%)' }}
    >
      <AlertCircle className="size-3 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [touched, setTouched] = useState(false);

  // Lazy-initialised Supabase browser client (no top-level construction)
  const getSupabase = useCallback(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
      ),
    []
  );

  const handleEmailChange = (v: string) => {
    setEmail(v);
    if (touched) setEmailError(validateEmail(v));
  };

  const handleBlur = () => {
    setTouched(true);
    setEmailError(validateEmail(email));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    setTouched(true);

    const err = validateEmail(email);
    setEmailError(err);
    if (err) return;

    setLoading(true);

    try {
      const supabase = getSupabase();
      const redirectTo = `${window.location.origin}/auth/reset-password`;

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        { redirectTo }
      );

      if (resetError) {
        setServerError(resetError.message);
        setLoading(false);
        return;
      }

      setSent(true);
    } catch {
      setServerError('A network error occurred. Please try again.');
      setLoading(false);
    }
  };

  const hasEmailErr = touched && !!emailError;

  // ── Success state ──
  if (sent) {
    return (
      <div className="text-center">
        <div
          className="mx-auto mb-6 flex size-16 items-center justify-center rounded-2xl border"
          style={{
            background: 'hsl(142 70% 45% / 0.1)',
            borderColor: 'hsl(142 70% 45% / 0.25)',
          }}
        >
          <CheckCircle2 className="size-8" style={{ color: 'hsl(142 60% 55%)' }} />
        </div>
        <h2 className="text-2xl font-bold text-slate-100 tracking-tight mb-3">Check your inbox</h2>
        <p className="text-sm text-slate-400 leading-relaxed mb-2">
          We sent a password-reset link to
        </p>
        <p className="text-sm font-semibold text-slate-200 mb-6 break-all">{email}</p>
        <p className="text-xs text-slate-500 leading-relaxed mb-8">
          The link expires in <strong className="text-slate-400">60 minutes</strong>. If you don&apos;t see the email, check your spam folder.
        </p>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => {
              setSent(false);
              setEmail('');
              setTouched(false);
              setEmailError(undefined);
            }}
            className="auth-btn-secondary w-full"
          >
            <Send className="size-4" aria-hidden />
            Send another link
          </button>
          <Link href="/auth/login" className="auth-btn-ghost flex items-center justify-center gap-2 w-full">
            <ArrowLeft className="size-4" aria-hidden />
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* ── Header ── */}
      <div className="mb-8">
        <div className="flex lg:hidden items-center gap-2 mb-6">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{
              background: 'linear-gradient(135deg, hsl(258 80% 60%), hsl(220 80% 55%))',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className="text-white">
              <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <polyline points="9,22 9,12 15,12 15,22" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <span className="text-sm font-semibold text-slate-200">Gezalink Portal</span>
        </div>

        <div
          className="mb-5 flex size-12 items-center justify-center rounded-xl border"
          style={{
            background: 'hsl(258 80% 55% / 0.1)',
            borderColor: 'hsl(258 80% 60% / 0.2)',
          }}
        >
          <Mail className="size-5" style={{ color: 'hsl(258 60% 70%)' }} />
        </div>

        <h2 className="text-2xl font-bold text-slate-100 tracking-tight">Reset your password</h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Enter the email address associated with your account and we&apos;ll send you a reset link.
        </p>
      </div>

      {/* ── Server error ── */}
      {serverError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-3 rounded-xl border p-4 text-sm"
          style={{
            background: 'hsl(0 80% 50% / 0.08)',
            borderColor: 'hsl(0 80% 55% / 0.25)',
            color: 'hsl(0 70% 70%)',
          }}
        >
          <AlertCircle className="size-4 mt-0.5 shrink-0" aria-hidden />
          <span>{serverError}</span>
        </div>
      )}

      {/* ── Form ── */}
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        <div>
          <label htmlFor="forgot-email" className="block mb-1.5 text-sm font-medium text-slate-300">
            Email address
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
              style={{ color: hasEmailErr ? 'hsl(0 80% 65%)' : 'hsl(0 0% 100% / 0.3)' }}
              aria-hidden
            />
            <input
              id="forgot-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
              onBlur={handleBlur}
              aria-invalid={hasEmailErr}
              aria-describedby={hasEmailErr ? 'forgot-email-error' : undefined}
              disabled={loading}
              className="auth-input pl-9"
              style={
                hasEmailErr
                  ? { borderColor: 'hsl(0 80% 55% / 0.6)', boxShadow: '0 0 0 3px hsl(0 80% 55% / 0.12)' }
                  : undefined
              }
            />
          </div>
          {hasEmailErr && <FieldError message={emailError} />}
        </div>

        <button
          id="forgot-submit"
          type="submit"
          disabled={loading}
          className="auth-btn-primary"
        >
          {loading ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Sending reset link…
            </>
          ) : (
            <>
              <Send className="size-4" aria-hidden />
              Send reset link
            </>
          )}
        </button>
      </form>

      {/* ── Back link ── */}
      <Link
        href="/auth/login"
        className="mt-5 flex items-center justify-center gap-2 text-sm transition-colors"
        style={{ color: 'hsl(0 0% 100% / 0.3)' }}
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        Back to sign in
      </Link>
    </div>
  );
}
