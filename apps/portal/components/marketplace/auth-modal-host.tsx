'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/i18n/navigation';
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
} from '@Gezalink/api/public/auth';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { useAuthModalStore } from '@/stores/auth-modal';
import { useAuthStore } from '@/stores/auth';
import { runGuestSync } from '@/lib/sync/orchestrator';

type Step = 'phone' | 'otp' | 'name';

/**
 * The single gated-conversion auth modal (§4). Phone → OTP → (name, if new) →
 * success. On success it flips client auth state, runs the guest→profile sync,
 * refreshes server components, closes, and replays the captured action.
 */
export function AuthModalHost() {
  const open = useAuthModalStore((s) => s.open);
  const reason = useAuthModalStore((s) => s.reason);
  const close = useAuthModalStore((s) => s.close);
  const runPending = useAuthModalStore((s) => s.runPending);
  const setUser = useAuthStore((s) => s.setUser);
  const queryClient = useQueryClient();
  const router = useRouter();

  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [name, setName] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setStep('phone');
    setPhone('');
    setOtp('');
    setName('');
    setUserId(null);
    setError(null);
    setLoading(false);
  };

  const onOpenChange = (v: boolean) => {
    if (!v) {
      close();
      reset();
    }
  };

  async function finish(uid: string) {
    setUser(uid);
    await runGuestSync(queryClient).catch(() => {});
    router.refresh();
    close();
    reset();
    runPending(); // replay the captured high-intent action
  }

  async function submitPhone() {
    setLoading(true);
    setError(null);
    const res = await requestOtpAction(phone.trim());
    setLoading(false);
    if (res.success) setStep('otp');
    else setError(res.error ?? 'Failed to send code');
  }

  async function submitOtp() {
    setLoading(true);
    setError(null);
    const res = await verifyOtpAction(phone.trim(), otp.trim());
    if (!res.success || !res.user) {
      setLoading(false);
      setError(res.error ?? 'Invalid verification code');
      return;
    }
    const uid = res.user.id as string;
    setUserId(uid);
    const profile = await getTenantProfile();
    setLoading(false);
    if (profile.data) await finish(uid);
    else setStep('name');
  }

  async function submitName() {
    if (!userId) return;
    setLoading(true);
    setError(null);
    const res = await createTenantProfile(userId, name.trim());
    setLoading(false);
    if (res.success) await finish(userId);
    else setError(res.error ?? 'Could not create your profile');
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{reason ?? 'Sign in to continue'}</DialogTitle>
          <DialogDescription>
            {step === 'phone' && 'Enter your phone number to receive a one-time code.'}
            {step === 'otp' && `Enter the 6-digit code sent to ${phone}.`}
            {step === 'name' && 'Almost there — what should we call you?'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {step === 'phone' && (
            <>
              <Input
                type="tel"
                inputMode="tel"
                autoFocus
                placeholder="+251 9XX XXX XXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && phone && submitPhone()}
              />
              <Button className="w-full" disabled={loading || !phone.trim()} onClick={submitPhone}>
                {loading ? 'Sending…' : 'Send code'}
              </Button>
            </>
          )}

          {step === 'otp' && (
            <>
              <Input
                inputMode="numeric"
                autoFocus
                maxLength={6}
                placeholder="123456"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && otp.length >= 4 && submitOtp()}
              />
              <Button className="w-full" disabled={loading || otp.length < 4} onClick={submitOtp}>
                {loading ? 'Verifying…' : 'Verify'}
              </Button>
              <button
                type="button"
                onClick={() => setStep('phone')}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
              >
                Change number
              </button>
            </>
          )}

          {step === 'name' && (
            <>
              <Input
                autoFocus
                placeholder="Full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && name.trim() && submitName()}
              />
              <Button className="w-full" disabled={loading || !name.trim()} onClick={submitName}>
                {loading ? 'Creating…' : 'Create account'}
              </Button>
            </>
          )}

          {error && <p className="text-center text-sm text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
