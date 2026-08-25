'use client';

import { useEffect, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { useRouter, usePathname } from '@/i18n/navigation';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  verifyOtpAction,
  signInWithPassword,
  startPhoneRegistration,
  startEmailRegistration,
  verifyEmailRegistrationOtp,
  completeRegistration,
  startPasswordReset,
  verifyResetOtp,
  setNewPassword,
} from '@Gezalink/api/public/auth';
import { detectIdentifier, validatePassword, type ResetChannel } from '@Gezalink/api/public/auth-core';
import { useAuthModalStore, type AuthModalMode } from '@/stores/auth-modal';
import { useAuthStore } from '@/stores/auth';
import { runGuestSync } from '@/lib/sync/orchestrator';

type Channel = 'phone' | 'email';

type Step =
  // signin
  | 'signin'
  // register
  | 'reg_channel'
  | 'reg_otp'
  | 'reg_details'
  // forgot
  | 'forgot_start'
  | 'forgot_otp'
  | 'forgot_newpw';

const START_STEP: Record<AuthModalMode, Step> = {
  signin: 'signin',
  register: 'reg_channel',
  forgot: 'forgot_start',
};

/**
 * Multi-method auth modal. Three flows only:
 *  • Sign in — email/phone + password OR Google
 *  • Sign up — phone (SMS OTP) OR email (email OTP) OR Google → set name/password
 *  • Forgot password — channel (phone/email) → OTP → new password
 *
 * Google is a full-page OAuth redirect and produces a complete profile on the
 * server side (see auth/callback/route.ts) — no "finish setup" follow-up.
 */
export function AuthModalHost() {
  const open = useAuthModalStore((s) => s.open);
  const reason = useAuthModalStore((s) => s.reason);
  const storeMode = useAuthModalStore((s) => s.mode);
  const close = useAuthModalStore((s) => s.close);
  const runPending = useAuthModalStore((s) => s.runPending);
  const setUser = useAuthStore((s) => s.setUser);
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const locale = useLocale();

  const [step, setStep] = useState<Step>('signin');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared field state across modes.
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [regChannel, setRegChannel] = useState<Channel>('phone');
  const [regIdentifier, setRegIdentifier] = useState(''); // phone or email being registered
  const [otp, setOtp] = useState('');
  const [name, setName] = useState('');
  const [forgotChannel, setForgotChannel] = useState<ResetChannel>('phone');
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);

  // Reset the machine to the mode the caller requested each time it opens.
  useEffect(() => {
    if (!open) return;
    setStep(START_STEP[storeMode]);
    setLoading(false);
    setError(null);
    setIdentifier('');
    setPassword('');
    setRegChannel('phone');
    setRegIdentifier('');
    setOtp('');
    setName('');
    setForgotChannel('phone');
    setPendingUserId(null);
  }, [open, storeMode]);

  const onOpenChange = (v: boolean) => {
    if (!v) close();
  };

  async function finish(uid: string) {
    setUser(uid, true);
    await runGuestSync(queryClient).catch(() => {});
    router.refresh();
    close();
    runPending();
  }

  // ── Google OAuth (full-page redirect) ──────────────────────────────────────
  async function signInWithGoogle() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) {
      setError('Google sign-in is unavailable right now.');
      return;
    }
    setLoading(true);
    setError(null);
    const supabase = createBrowserClient(url, anon);
    const next = pathname && /^\/(?!\/)/.test(pathname) ? pathname : '/';
    const redirectTo = `${window.location.origin}/${locale}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error: oErr } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (oErr) {
      setLoading(false);
      setError('Could not start Google sign-in. Please try again.');
    }
    // On success the browser navigates to Google; nothing else to do here.
  }

  // ── Sign in (password) ─────────────────────────────────────────────────────
  async function submitSignIn() {
    if (!detectIdentifier(identifier)) {
      setError('Enter a valid email or phone number.');
      return;
    }
    setLoading(true);
    setError(null);
    const res = await signInWithPassword(identifier.trim(), password);
    if (!res.success || !res.user) {
      setLoading(false);
      setError(res.error ?? 'Incorrect credentials.');
      return;
    }
    await finish(res.user.id as string);
  }

  // ── Register (channel → OTP → details) ─────────────────────────────────────
  async function submitRegChannel() {
    setLoading(true);
    setError(null);
    const value = regIdentifier.trim();
    const res =
      regChannel === 'phone'
        ? await startPhoneRegistration(value)
        : await startEmailRegistration(value);
    setLoading(false);
    if (res.success) setStep('reg_otp');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitRegOtp() {
    setLoading(true);
    setError(null);
    const value = regIdentifier.trim();
    const res =
      regChannel === 'phone'
        ? await verifyOtpAction(value, otp.trim())
        : await verifyEmailRegistrationOtp(value, otp.trim());
    setLoading(false);
    if (!res.success || !res.user) {
      setError(res.error ?? 'Invalid code.');
      return;
    }
    setPendingUserId(res.user.id as string);
    setStep('reg_details');
  }

  async function submitRegDetails() {
    if (!pendingUserId) return;
    const pwErr = validatePassword(password);
    if (pwErr) {
      setError(pwErr);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await completeRegistration(pendingUserId, {
      fullName: name.trim(),
      password,
    });
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(res.error ?? 'Could not create your account.');
  }

  // ── Forgot password (channel → OTP → new password) ─────────────────────────
  async function submitForgotStart() {
    setLoading(true);
    setError(null);
    const res = await startPasswordReset(forgotChannel, identifier.trim());
    setLoading(false);
    if (res.success) setStep('forgot_otp');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitForgotOtp() {
    setLoading(true);
    setError(null);
    const res = await verifyResetOtp(forgotChannel, identifier.trim(), otp.trim());
    setLoading(false);
    if (!res.success || !res.user) {
      setError(res.error ?? 'Invalid code.');
      return;
    }
    setPendingUserId(res.user.id as string);
    setStep('forgot_newpw');
  }

  async function submitForgotNewPw() {
    if (!pendingUserId) return;
    const pwErr = validatePassword(password);
    if (pwErr) {
      setError(pwErr);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await setNewPassword(password);
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(res.error ?? 'Could not update your password.');
  }

  const title =
    step === 'signin'
      ? reason ?? 'Sign in'
      : step.startsWith('reg_')
        ? 'Create your account'
        : step.startsWith('forgot_')
          ? 'Reset your password'
          : reason ?? 'Sign in';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{describe(step, regChannel, regIdentifier)}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* SIGN IN */}
          {step === 'signin' && (
            <>
              <Input
                autoFocus
                placeholder="Email or phone"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <Input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && identifier && password && submitSignIn()}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier('');
                    setStep('forgot_start');
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Forgot password?
                </button>
              </div>
              <Button className="w-full" disabled={loading || !identifier || !password} onClick={submitSignIn}>
                {loading ? 'Signing in…' : 'Sign in'}
              </Button>

              <div className="flex items-center gap-3 py-1">
                <span className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">or</span>
                <span className="h-px flex-1 bg-border" />
              </div>

              <Button variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                Continue with Google
              </Button>

              <div className="pt-1 text-center text-sm text-muted-foreground">
                New here?{' '}
                <button
                  type="button"
                  onClick={() => setStep('reg_channel')}
                  className="font-medium text-primary hover:underline"
                >
                  Create an account
                </button>
              </div>
            </>
          )}

          {/* REGISTER — channel + identifier */}
          {step === 'reg_channel' && (
            <>
              <div className="flex gap-2">
                <ChannelChip active={regChannel === 'phone'} onClick={() => setRegChannel('phone')} label="Phone" />
                <ChannelChip active={regChannel === 'email'} onClick={() => setRegChannel('email')} label="Email" />
              </div>
              <Input
                autoFocus
                type={regChannel === 'phone' ? 'tel' : 'email'}
                inputMode={regChannel === 'phone' ? 'tel' : 'email'}
                placeholder={regChannel === 'phone' ? '+251 9XX XXX XXX' : 'you@example.com'}
                value={regIdentifier}
                onChange={(e) => setRegIdentifier(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && regIdentifier.trim() && submitRegChannel()}
              />
              <Button className="w-full" disabled={loading || !regIdentifier.trim()} onClick={submitRegChannel}>
                {loading ? 'Sending…' : 'Send code'}
              </Button>

              <div className="flex items-center gap-3 py-1">
                <span className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">or</span>
                <span className="h-px flex-1 bg-border" />
              </div>
              <Button variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                Continue with Google
              </Button>

              <BackLink onClick={() => setStep('signin')} label="Back to sign in" />
            </>
          )}

          {/* REGISTER — otp */}
          {step === 'reg_otp' && (
            <OtpStep
              otp={otp}
              setOtp={setOtp}
              loading={loading}
              onSubmit={submitRegOtp}
              onBack={() => setStep('reg_channel')}
              backLabel={regChannel === 'phone' ? 'Change number' : 'Change email'}
            />
          )}

          {/* REGISTER — details */}
          {step === 'reg_details' && (
            <>
              <Input autoFocus placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
              <Input
                type="password"
                placeholder="Create a password (min 8 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button className="w-full" disabled={loading || !name.trim() || !password} onClick={submitRegDetails}>
                {loading ? 'Creating…' : 'Create account'}
              </Button>
            </>
          )}

          {/* FORGOT — start */}
          {step === 'forgot_start' && (
            <>
              <div className="flex gap-2">
                <ChannelChip active={forgotChannel === 'phone'} onClick={() => setForgotChannel('phone')} label="Phone" />
                <ChannelChip active={forgotChannel === 'email'} onClick={() => setForgotChannel('email')} label="Email" />
              </div>
              <Input
                autoFocus
                placeholder={forgotChannel === 'phone' ? '+251 9XX XXX XXX' : 'you@example.com'}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <Button className="w-full" disabled={loading || !identifier.trim()} onClick={submitForgotStart}>
                {loading ? 'Sending…' : 'Send reset code'}
              </Button>
              <BackLink onClick={() => setStep('signin')} label="Back to sign in" />
            </>
          )}

          {/* FORGOT — otp */}
          {step === 'forgot_otp' && (
            <OtpStep
              otp={otp}
              setOtp={setOtp}
              loading={loading}
              onSubmit={submitForgotOtp}
              onBack={() => setStep('forgot_start')}
              backLabel="Change"
            />
          )}

          {/* FORGOT — new password */}
          {step === 'forgot_newpw' && (
            <>
              <Input
                autoFocus
                type="password"
                placeholder="New password (min 8 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && password && submitForgotNewPw()}
              />
              <Button className="w-full" disabled={loading || !password} onClick={submitForgotNewPw}>
                {loading ? 'Updating…' : 'Set new password'}
              </Button>
            </>
          )}

          {error && <p className="text-center text-sm text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function describe(step: Step, regChannel: Channel, regIdentifier: string): string {
  switch (step) {
    case 'signin':
      return 'Use your email or phone and password, or continue with Google.';
    case 'reg_channel':
      return 'Register with a phone number, email, or Google.';
    case 'reg_otp':
      return `Enter the code sent to ${regIdentifier || (regChannel === 'phone' ? 'your phone' : 'your email')}.`;
    case 'forgot_otp':
      return 'Enter the code we just sent you.';
    case 'reg_details':
      return 'Set a name and password to finish creating your account.';
    case 'forgot_start':
      return 'Where should we send your reset code?';
    case 'forgot_newpw':
      return 'Choose a new password for your account.';
    default:
      return '';
  }
}

function OtpStep({
  otp,
  setOtp,
  loading,
  onSubmit,
  onBack,
  backLabel,
}: {
  otp: string;
  setOtp: (v: string) => void;
  loading: boolean;
  onSubmit: () => void;
  onBack: () => void;
  backLabel: string;
}) {
  return (
    <>
      <Input
        inputMode="numeric"
        autoFocus
        maxLength={6}
        placeholder="123456"
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => e.key === 'Enter' && otp.length >= 4 && onSubmit()}
      />
      <Button className="w-full" disabled={loading || otp.length < 4} onClick={onSubmit}>
        {loading ? 'Verifying…' : 'Verify'}
      </Button>
      <BackLink onClick={onBack} label={backLabel} />
    </>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
    >
      {label}
    </button>
  );
}

function ChannelChip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium ${
        active ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'
      }`}
    >
      {label}
    </button>
  );
}
