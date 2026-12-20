'use client';

import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Eye, EyeOff, Lock, Loader2, AlertCircle, CheckCircle2,
  ShieldCheck, ArrowLeft, Check, X,
} from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { BrandIcon } from '@/components/brand/brand-icon';

// ── Password strength ────────────────────────────────────────────────────────

interface StrengthRule {
  label: string;
  test: (p: string) => boolean;
}

const RULES: StrengthRule[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'At least one uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'At least one number', test: (p) => /\d/.test(p) },
  { label: 'At least one special character', test: (p) => /[^A-Za-z0-9]/.test(p) },
];

function getStrength(password: string): number {
  return RULES.filter((r) => r.test(password)).length;
}

const STRENGTH_LABELS = ['', 'Weak', 'Fair', 'Good', 'Strong'];
const STRENGTH_COLORS = [
  '',
  'hsl(0 80% 55%)',
  'hsl(35 90% 55%)',
  'hsl(50 90% 50%)',
  'hsl(142 60% 50%)',
];

// ── Validation ───────────────────────────────────────────────────────────────

interface FieldErrors {
  password?: string;
  confirm?: string;
}

function validate(password: string, confirm: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!password) {
    errors.password = 'New password is required.';
  } else if (password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  }
  if (!confirm) {
    errors.confirm = 'Please confirm your new password.';
  } else if (password !== confirm) {
    errors.confirm = 'Passwords do not match.';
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

function StrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const score = getStrength(password);

  return (
    <div className="mt-3 space-y-2">
      {/* Bar */}
      <div className="flex gap-1">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-1 flex-1 rounded-full transition-all duration-300"
            style={{
              background: i <= score ? STRENGTH_COLORS[score] : 'hsl(0 0% 100% / 0.08)',
            }}
          />
        ))}
      </div>
      {/* Label */}
      <div className="flex items-center justify-between">
        <span
          className="text-xs font-medium transition-colors"
          style={{ color: score > 0 ? STRENGTH_COLORS[score] : 'transparent' }}
        >
          {STRENGTH_LABELS[score]}
        </span>
      </div>
      {/* Rules checklist */}
      <ul className="space-y-1">
        {RULES.map((rule) => {
          const pass = rule.test(password);
          return (
            <li
              key={rule.label}
              className="flex items-center gap-1.5 text-xs transition-colors"
              style={{ color: pass ? 'hsl(142 50% 55%)' : 'hsl(0 0% 100% / 0.35)' }}
            >
              {pass ? <Check className="size-3 shrink-0" /> : <X className="size-3 shrink-0" />}
              {rule.label}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

type PageState = 'loading_session' | 'no_session' | 'form' | 'success';

function ResetPasswordForm() {
  const router = useRouter();
  const [pageState, setPageState] = useState<PageState>('loading_session');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  /**
   * Phase 2 replaced the whole session-detection dance above this line
   * (docs/api/migration-to-rest-api.md §2.7), and the mechanism is genuinely
   * different rather than renamed.
   *
   * **Supabase** put a *session* in the URL fragment
   * (`#access_token=…&type=recovery`), had its client parse the fragment
   * asynchronously, fired a `PASSWORD_RECOVERY` event, and left this page
   * polling `getSession()` behind a 1.5-second `setTimeout` because there was no
   * reliable way to know when parsing had finished. Following the link signed you
   * in; `updateUser({ password })` then changed the password of whoever the
   * session said you were.
   *
   * **Better Auth** puts a single-use *token* in the query string
   * (`?token=…`), and `resetPassword({ token, newPassword })` exchanges it. No
   * session is created by following the link, nothing is parsed out of a
   * fragment, and there is nothing to wait for — so the race, the timeout and the
   * event listener all go away, and the token's presence is synchronously
   * knowable.
   *
   * It is also a smaller blast radius: a leaked recovery URL used to hand over a
   * live session; now it hands over one password reset, consumed on use.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page state follows whether the reset token is present
    setPageState(token ? 'form' : 'no_session');
  }, [token]);

  const handleBlur = useCallback(
    (field: 'password' | 'confirm') => {
      setTouched((prev) => ({ ...prev, [field]: true }));
      const errs = validate(password, confirm);
      setFieldErrors((prev) => ({ ...prev, [field]: errs[field] }));
    },
    [password, confirm]
  );

  const handlePasswordChange = (v: string) => {
    setPassword(v);
    if (touched.password) {
      const errs = validate(v, confirm);
      setFieldErrors((prev) => ({ ...prev, password: errs.password }));
    }
    if (touched.confirm && confirm) {
      const errs = validate(v, confirm);
      setFieldErrors((prev) => ({ ...prev, confirm: errs.confirm }));
    }
  };

  const handleConfirmChange = (v: string) => {
    setConfirm(v);
    if (touched.confirm) {
      const errs = validate(password, v);
      setFieldErrors((prev) => ({ ...prev, confirm: errs.confirm }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    setTouched({ password: true, confirm: true });

    const errs = validate(password, confirm);
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const score = getStrength(password);
    if (score < 2) {
      setFieldErrors({ password: 'Please choose a stronger password.' });
      return;
    }

    setLoading(true);

    if (!token) {
      setPageState('no_session');
      return;
    }

    try {
      const { error: updateError } = await authClient.resetPassword({ newPassword: password, token });

      if (updateError) {
        // Covers an expired or already-consumed token as well as a rejected
        // password, which is why the message is shown rather than swallowed.
        setServerError(updateError.message ?? 'Could not reset your password. Please request a new link.');
        setLoading(false);
        return;
      }

      setPageState('success');
    } catch {
      setServerError('A network error occurred. Please try again.');
      setLoading(false);
    }
  };

  const hasPwErr = touched.password && !!fieldErrors.password;
  const hasConfirmErr = touched.confirm && !!fieldErrors.confirm;

  // ── Loading state ──
  if (pageState === 'loading_session') {
    return (
      <div className="flex flex-col items-center justify-center gap-5 py-16 text-center">
        <Loader2 className="size-8 animate-spin" style={{ color: 'hsl(160 60% 65%)' }} />
        <div>
          <p className="text-sm font-medium text-slate-300">Verifying your reset link…</p>
          <p className="text-xs text-slate-500 mt-1">This will only take a moment.</p>
        </div>
      </div>
    );
  }

  // ── Invalid/expired link state ──
  if (pageState === 'no_session') {
    return (
      <div className="text-center">
        <div
          className="mx-auto mb-6 flex size-16 items-center justify-center rounded-2xl border"
          style={{
            background: 'hsl(0 80% 50% / 0.08)',
            borderColor: 'hsl(0 80% 55% / 0.25)',
          }}
        >
          <AlertCircle className="size-8" style={{ color: 'hsl(0 70% 65%)' }} />
        </div>
        <h2 className="text-2xl font-bold text-slate-100 tracking-tight mb-3">Link expired</h2>
        <p className="text-sm text-slate-400 leading-relaxed mb-8">
          This password reset link is invalid or has expired. Reset links are valid for <strong className="text-slate-300">60 minutes</strong>. Please request a new one.
        </p>
        <Link href="/auth/forgot-password" className="auth-btn-primary flex items-center justify-center gap-2 w-full">
          Request a new link
        </Link>
        <Link
          href="/auth/login"
          className="mt-4 flex items-center justify-center gap-2 text-sm transition-colors"
          style={{ color: 'hsl(0 0% 100% / 0.3)' }}
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Back to sign in
        </Link>
      </div>
    );
  }

  // ── Success state ──
  if (pageState === 'success') {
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
        <h2 className="text-2xl font-bold text-slate-100 tracking-tight mb-3">Password updated!</h2>
        <p className="text-sm text-slate-400 leading-relaxed mb-8">
          Your password has been changed successfully. You can now sign in with your new password.
        </p>
        <button
          type="button"
          onClick={() => router.push('/auth/login')}
          className="auth-btn-primary w-full"
        >
          <ShieldCheck className="size-4" aria-hidden />
          Go to Sign In
        </button>
      </div>
    );
  }

  // ── Form state ──
  return (
    <div>
      {/* ── Header ── */}
      <div className="mb-8">
        <div className="flex lg:hidden items-center gap-2 mb-6">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, #12936a, #0a5a40)' }}
          >
            <BrandIcon variant="dark" className="w-4 h-4" />
          </div>
          <span className="text-sm font-semibold text-slate-200">Gezalink Portal</span>
        </div>

        <div
          className="mb-5 flex size-12 items-center justify-center rounded-xl border"
          style={{
            background: 'hsl(160 70% 45% / 0.1)',
            borderColor: 'hsl(160 70% 45% / 0.2)',
          }}
        >
          <Lock className="size-5" style={{ color: 'hsl(160 60% 65%)' }} />
        </div>

        <h2 className="text-2xl font-bold text-slate-100 tracking-tight">Set a new password</h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Choose a strong password that you haven&apos;t used before.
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
        {/* New password */}
        <div>
          <label htmlFor="reset-password" className="block mb-1.5 text-sm font-medium text-slate-300">
            New password
          </label>
          <div className="relative">
            <Lock
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
              style={{ color: hasPwErr ? 'hsl(0 80% 65%)' : 'hsl(0 0% 100% / 0.3)' }}
              aria-hidden
            />
            <input
              id="reset-password"
              name="password"
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => handlePasswordChange(e.target.value)}
              onBlur={() => handleBlur('password')}
              aria-invalid={hasPwErr}
              aria-describedby={hasPwErr ? 'reset-password-error' : undefined}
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
          <StrengthMeter password={password} />
        </div>

        {/* Confirm password */}
        <div>
          <label htmlFor="reset-confirm" className="block mb-1.5 text-sm font-medium text-slate-300">
            Confirm new password
          </label>
          <div className="relative">
            <Lock
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4"
              style={{ color: hasConfirmErr ? 'hsl(0 80% 65%)' : 'hsl(0 0% 100% / 0.3)' }}
              aria-hidden
            />
            <input
              id="reset-confirm"
              name="confirm"
              type={showConfirm ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="••••••••"
              value={confirm}
              onChange={(e) => handleConfirmChange(e.target.value)}
              onBlur={() => handleBlur('confirm')}
              aria-invalid={hasConfirmErr}
              aria-describedby={hasConfirmErr ? 'reset-confirm-error' : undefined}
              disabled={loading}
              className="auth-input pl-9 pr-10"
              style={
                hasConfirmErr
                  ? { borderColor: 'hsl(0 80% 55% / 0.6)', boxShadow: '0 0 0 3px hsl(0 80% 55% / 0.12)' }
                  : undefined
              }
            />
            <button
              type="button"
              aria-label={showConfirm ? 'Hide password' : 'Show password'}
              onClick={() => setShowConfirm((v) => !v)}
              disabled={loading}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors disabled:pointer-events-none"
            >
              {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {hasConfirmErr && <FieldError message={fieldErrors.confirm} />}
          {/* Match indicator */}
          {confirm && !hasConfirmErr && password === confirm && (
            <p
              className="mt-1.5 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'hsl(142 50% 55%)' }}
            >
              <Check className="size-3" aria-hidden />
              Passwords match
            </p>
          )}
        </div>

        <button
          id="reset-submit"
          type="submit"
          disabled={loading}
          className="auth-btn-primary"
        >
          {loading ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Updating password…
            </>
          ) : (
            <>
              <ShieldCheck className="size-4" aria-hidden />
              Update password
            </>
          )}
        </button>
      </form>
    </div>
  );
}

export default function ResetPasswordPage() {
  // useSearchParams (the recovery token) requires a Suspense boundary during
  // prerender — same pattern as ../verify-2fa/page.tsx.
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}
