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
  requestOtpAction,
  verifyOtpAction,
  createTenantProfile,
  signInWithPassword,
  startPhoneRegistration,
  completeRegistration,
  startPasswordReset,
  verifyResetOtp,
  setNewPassword,
  startPhoneLink,
  completeProfileWithPhone,
} from '@Gezalink/api/public/auth';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { detectIdentifier, validatePassword, type ResetChannel } from '@Gezalink/api/public/auth-core';
import { useAuthModalStore, type AuthModalMode } from '@/stores/auth-modal';
import { useAuthStore } from '@/stores/auth';
import { runGuestSync } from '@/lib/sync/orchestrator';

type Step =
  // signin
  | 'signin'
  // register
  | 'reg_phone'
  | 'reg_otp'
  | 'reg_details'
  // forgot
  | 'forgot_start'
  | 'forgot_otp'
  | 'forgot_newpw'
  // legacy OTP sign-in fallback / new-user name after OTP
  | 'otp_phone'
  | 'otp_code'
  | 'otp_name'
  // complete profile after Google (no phone)
  | 'complete_phone'
  | 'complete_otp';

const START_STEP: Record<AuthModalMode, Step> = {
  signin: 'signin',
  register: 'reg_phone',
  forgot: 'forgot_start',
  complete: 'complete_phone',
};

/**
 * Multi-method auth modal (§4). Modes: sign-in (email/phone + password or
 * Google), register (phone → OTP → name + password), forgot (channel → OTP →
 * new password), and complete-profile (add a phone after a Google login). On
 * success it flips client auth state, runs the guest→profile sync, refreshes
 * server components, closes, and replays the captured high-intent action.
 * Google is a full-page OAuth redirect, so only route-level intent survives it.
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
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<ResetChannel>('phone');
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);

  // Reset the machine to the mode the caller requested each time it opens.
  useEffect(() => {
    if (!open) return;
    setStep(START_STEP[storeMode]);
    setLoading(false);
    setError(null);
    setIdentifier('');
    setPassword('');
    setPhone('');
    setOtp('');
    setName('');
    setEmail('');
    setChannel('phone');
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

  // ── Register (phone → OTP → details) ───────────────────────────────────────
  async function submitRegPhone() {
    setLoading(true);
    setError(null);
    const res = await startPhoneRegistration(phone.trim());
    setLoading(false);
    if (res.success) setStep('reg_otp');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitRegOtp() {
    setLoading(true);
    setError(null);
    const res = await verifyOtpAction(phone.trim(), otp.trim());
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
      email: email.trim() || undefined,
    });
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(res.error ?? 'Could not create your account.');
  }

  // ── Forgot password (channel → OTP → new password) ─────────────────────────
  async function submitForgotStart() {
    setLoading(true);
    setError(null);
    const res = await startPasswordReset(channel, identifier.trim());
    setLoading(false);
    if (res.success) setStep('forgot_otp');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitForgotOtp() {
    setLoading(true);
    setError(null);
    const res = await verifyResetOtp(channel, identifier.trim(), otp.trim());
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

  // ── Legacy OTP sign-in fallback (accounts without a password) ──────────────
  async function submitOtpPhone() {
    setLoading(true);
    setError(null);
    const res = await requestOtpAction(phone.trim());
    setLoading(false);
    if (res.success) setStep('otp_code');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitOtpCode() {
    setLoading(true);
    setError(null);
    const res = await verifyOtpAction(phone.trim(), otp.trim());
    if (!res.success || !res.user) {
      setLoading(false);
      setError(res.error ?? 'Invalid code.');
      return;
    }
    const uid = res.user.id as string;
    setPendingUserId(uid);
    const profile = await getTenantProfile();
    setLoading(false);
    if (profile.data) await finish(uid);
    else setStep('otp_name');
  }

  async function submitOtpName() {
    if (!pendingUserId) return;
    setLoading(true);
    setError(null);
    // Legacy OTP accounts have no password — just create the profile by name.
    const res = await createTenantProfile(pendingUserId, name.trim());
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(res.error ?? 'Could not finish signing in.');
  }

  // ── Complete profile after Google (add a phone) ────────────────────────────
  async function submitCompletePhone() {
    setLoading(true);
    setError(null);
    const res = await startPhoneLink(phone.trim());
    setLoading(false);
    if (res.success) setStep('complete_otp');
    else setError(res.error ?? 'Could not send the code.');
  }

  async function submitCompleteOtp() {
    setLoading(true);
    setError(null);
    const res = await completeProfileWithPhone(name.trim() || 'GezaLink user', phone.trim(), otp.trim());
    setLoading(false);
    if (!res.success) {
      setError(res.error ?? 'Could not verify the code.');
      return;
    }
    const uid = useAuthStore.getState().userId;
    if (uid) await finish(uid);
    else {
      router.refresh();
      close();
    }
  }

  const title =
    step === 'signin'
      ? reason ?? 'Sign in'
      : step.startsWith('reg_')
        ? 'Create your account'
        : step.startsWith('forgot_')
          ? 'Reset your password'
          : step.startsWith('complete_')
            ? 'Add your phone number'
            : reason ?? 'Sign in';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{describe(step, phone)}</DialogDescription>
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
                  onClick={() => setStep('forgot_start')}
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
                  onClick={() => setStep('reg_phone')}
                  className="font-medium text-primary hover:underline"
                >
                  Create an account
                </button>
              </div>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setStep('otp_phone')}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Sign in with a phone code instead
                </button>
              </div>
            </>
          )}

          {/* REGISTER — phone */}
          {step === 'reg_phone' && (
            <PhoneStep
              phone={phone}
              setPhone={setPhone}
              loading={loading}
              cta={loading ? 'Sending…' : 'Send code'}
              onSubmit={submitRegPhone}
              footer={
                <BackLink onClick={() => setStep('signin')} label="Back to sign in" />
              }
            />
          )}

          {/* REGISTER — otp */}
          {step === 'reg_otp' && (
            <OtpStep otp={otp} setOtp={setOtp} loading={loading} onSubmit={submitRegOtp} onBack={() => setStep('reg_phone')} />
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
              <Input
                type="email"
                placeholder="Email (optional)"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
                <ChannelChip active={channel === 'phone'} onClick={() => setChannel('phone')} label="Phone" />
                <ChannelChip active={channel === 'email'} onClick={() => setChannel('email')} label="Email" />
              </div>
              <Input
                autoFocus
                placeholder={channel === 'phone' ? '+251 9XX XXX XXX' : 'you@example.com'}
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
            <OtpStep otp={otp} setOtp={setOtp} loading={loading} onSubmit={submitForgotOtp} onBack={() => setStep('forgot_start')} />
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

          {/* LEGACY OTP sign-in */}
          {step === 'otp_phone' && (
            <PhoneStep
              phone={phone}
              setPhone={setPhone}
              loading={loading}
              cta={loading ? 'Sending…' : 'Send code'}
              onSubmit={submitOtpPhone}
              footer={<BackLink onClick={() => setStep('signin')} label="Back to sign in" />}
            />
          )}
          {step === 'otp_code' && (
            <OtpStep otp={otp} setOtp={setOtp} loading={loading} onSubmit={submitOtpCode} onBack={() => setStep('otp_phone')} />
          )}
          {step === 'otp_name' && (
            <>
              <Input autoFocus placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
              <Button className="w-full" disabled={loading || !name.trim()} onClick={submitOtpName}>
                {loading ? 'Finishing…' : 'Continue'}
              </Button>
            </>
          )}

          {/* COMPLETE profile after Google */}
          {step === 'complete_phone' && (
            <PhoneStep
              phone={phone}
              setPhone={setPhone}
              loading={loading}
              cta={loading ? 'Sending…' : 'Send code'}
              onSubmit={submitCompletePhone}
              footer={null}
            />
          )}
          {step === 'complete_otp' && (
            <OtpStep otp={otp} setOtp={setOtp} loading={loading} onSubmit={submitCompleteOtp} onBack={() => setStep('complete_phone')} />
          )}

          {error && <p className="text-center text-sm text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function describe(step: Step, phone: string): string {
  switch (step) {
    case 'signin':
      return 'Use your email or phone and password, or continue with Google.';
    case 'reg_phone':
    case 'otp_phone':
    case 'complete_phone':
      return 'Enter your phone number to receive a one-time code.';
    case 'reg_otp':
    case 'otp_code':
    case 'forgot_otp':
    case 'complete_otp':
      return `Enter the code sent to ${phone || 'you'}.`;
    case 'reg_details':
      return 'Set a name and password to finish creating your account.';
    case 'forgot_start':
      return 'Where should we send your reset code?';
    case 'forgot_newpw':
      return 'Choose a new password for your account.';
    case 'otp_name':
      return 'Almost there — what should we call you?';
    default:
      return '';
  }
}

function PhoneStep({
  phone,
  setPhone,
  loading,
  cta,
  onSubmit,
  footer,
}: {
  phone: string;
  setPhone: (v: string) => void;
  loading: boolean;
  cta: string;
  onSubmit: () => void;
  footer: React.ReactNode;
}) {
  return (
    <>
      <Input
        type="tel"
        inputMode="tel"
        autoFocus
        placeholder="+251 9XX XXX XXX"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && phone && onSubmit()}
      />
      <Button className="w-full" disabled={loading || !phone.trim()} onClick={onSubmit}>
        {cta}
      </Button>
      {footer}
    </>
  );
}

function OtpStep({
  otp,
  setOtp,
  loading,
  onSubmit,
  onBack,
}: {
  otp: string;
  setOtp: (v: string) => void;
  loading: boolean;
  onSubmit: () => void;
  onBack: () => void;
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
      <BackLink onClick={onBack} label="Change number" />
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
