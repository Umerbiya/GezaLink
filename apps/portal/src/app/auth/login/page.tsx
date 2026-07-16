'use client';

import React, { useState, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Mail, Lock, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';

// ── Types ───────────────────────────────────────────────────────────────────

interface FieldErrors {
  email?: string;
  password?: string;
}

// ── Validation ──────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!email.trim()) {
    errors.email = 'Email address is required.';
  } else if (!EMAIL_RE.test(email)) {
    errors.email = 'Please enter a valid email address.';
  }
  if (!password) {
    errors.password = 'Password is required.';
  } else if (password.length < 6) {
    errors.password = 'Password must be at least 6 characters.';
  }
  return errors;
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

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  // Surface why the user landed here: a revoked account (§1.5) or an idle sign-out (§6.7).
  // Read post-mount from the URL: a lazy useState initializer would read `window`
  // during SSR and cause a hydration mismatch, so an effect is the correct pattern.
  useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get('error');
    if (reason === 'revoked') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot URL flash message read after mount
      setServerError('Your access has been revoked. Contact your Super Admin.');
    } else if (reason === 'idle') {
      setServerError('You were signed out due to inactivity. Please sign in again.');
    } else if (reason === 'unauthorized') {
      setServerError('Your session has expired or is invalid. Please sign in again.');
    }
  }, []);

  // Real-time field validation on blur
  const handleBlur = useCallback(
    (field: 'email' | 'password') => {
      setTouched((prev) => ({ ...prev, [field]: true }));
      const errs = validate(email, password);
      setFieldErrors((prev) => ({ ...prev, [field]: errs[field] }));
    },
    [email, password]
  );

  const handleEmailChange = (v: string) => {
    setEmail(v);
    if (touched.email) {
      const errs = validate(v, password);
      setFieldErrors((prev) => ({ ...prev, email: errs.email }));
    }
  };

  const handlePasswordChange = (v: string) => {
    setPassword(v);
    if (touched.password) {
      const errs = validate(email, v);
      setFieldErrors((prev) => ({ ...prev, password: errs.password }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');

    // Mark all fields touched and validate
    setTouched({ email: true, password: true });
    const errs = validate(email, password);
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLoading(true);

    try {
      const formData = new FormData();
      formData.append('email', email.trim().toLowerCase());
      formData.append('password', password);

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        const raw: string = data.error ?? 'Sign in failed. Please try again.';

        if (res.status === 401 || raw.toLowerCase().includes('invalid login')) {
          setServerError('Incorrect email or password. Please check your credentials and try again.');
        } else if (res.status === 403) {
          // Profile not found or wrong role — show the exact message from the server
          setServerError(raw);
        } else if (res.status === 429) {
          setServerError('Too many sign-in attempts. Please wait a few minutes and try again.');
        } else {
          setServerError(raw);
        }
        setLoading(false);
        return;
      }

      // Factor 1 passed → a one-time code was emailed. Continue to the 2FA step;
      // verifying the code there is what establishes the session (§6.7).
      if (data?.needs2fa) {
        window.location.assign(`/auth/verify-2fa?email=${encodeURIComponent(data.email ?? email.trim().toLowerCase())}`);
        return;
      }

      // Fallback (e.g. 2FA disabled) — hard redirect so middleware picks up cookies.
      window.location.replace('/dashboard');

    } catch {
      setServerError('A network error occurred. Please check your connection and try again.');
      setLoading(false);
    }
  };

  const hasEmailErr = touched.email && !!fieldErrors.email;
  const hasPwErr = touched.password && !!fieldErrors.password;

  return (
    <div>
      {/* ── Header ── */}
      <div className="mb-8">
        {/* Mobile logo */}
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

        <h2 className="text-2xl font-bold text-slate-100 tracking-tight">Welcome back</h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Sign in to your portal account to continue.
        </p>
      </div>

      {/* ── Server error banner ── */}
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
        {/* Email */}
        <div>
          <label
            htmlFor="login-email"
            className="block mb-1.5 text-sm font-medium text-slate-300"
          >
            Email address
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
              style={{ color: hasEmailErr ? 'hsl(0 80% 65%)' : 'hsl(0 0% 100% / 0.3)' }}
              aria-hidden
            />
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
              onBlur={() => handleBlur('email')}
              aria-invalid={hasEmailErr}
              aria-describedby={hasEmailErr ? 'login-email-error' : undefined}
              disabled={loading}
              className="auth-input pl-9"
              style={
                hasEmailErr
                  ? { borderColor: 'hsl(0 80% 55% / 0.6)', boxShadow: '0 0 0 3px hsl(0 80% 55% / 0.12)' }
                  : undefined
              }
            />
          </div>
          {hasEmailErr && <FieldError message={fieldErrors.email} />}
        </div>

        {/* Password */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="text-sm font-medium text-slate-300">
              Password
            </label>
            <Link
              href="/auth/forgot-password"
              className="text-xs font-medium transition-colors"
              style={{ color: 'hsl(258 60% 70%)' }}
              tabIndex={0}
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Lock
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
              style={{ color: hasPwErr ? 'hsl(0 80% 65%)' : 'hsl(0 0% 100% / 0.3)' }}
              aria-hidden
            />
            <input
              id="login-password"
              name="password"
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => handlePasswordChange(e.target.value)}
              onBlur={() => handleBlur('password')}
              aria-invalid={hasPwErr}
              aria-describedby={hasPwErr ? 'login-password-error' : undefined}
              disabled={loading}
              className="auth-input pl-9 pr-10"
              style={
                hasPwErr
                  ? { borderColor: 'hsl(0 80% 55% / 0.6)', boxShadow: '0 0 0 3px hsl(0 80% 55% / 0.12)' }
                  : undefined
              }
            />
            <button
              type="button"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((v) => !v)}
              disabled={loading}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors disabled:pointer-events-none"
            >
              {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {hasPwErr && <FieldError message={fieldErrors.password} />}
        </div>

        {/* Submit */}
        <button
          id="login-submit"
          type="submit"
          disabled={loading}
          className="auth-btn-primary"
        >
          {loading ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Signing in…
            </>
          ) : (
            <>
              <ShieldCheck className="size-4" aria-hidden />
              Sign in to Portal
            </>
          )}
        </button>
      </form>

      {/* ── Footer ── */}
      <p className="mt-6 text-center text-xs text-slate-600">
        Access is restricted to authorised Gezalink personnel only.
      </p>
    </div>
  );
}
