'use client';

import { useEffect, useState } from 'react';
import { authClient } from '@Gezalink/auth/client';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter, usePathname } from '@/i18n/navigation';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ChoiceGroup } from '@/components/marketplace/choice-group';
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
import {
  detectIdentifier,
  passwordErrorCode,
  MIN_PASSWORD_LENGTH,
  type AuthErrorCode,
  type ResetChannel,
} from '@Gezalink/api/public/auth-core';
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

/** Every server action result carries a machine `code`; render it in-locale. */
type AuthResult = { success: boolean; error?: string; code?: AuthErrorCode };

/**
 * Multi-method auth modal. Three flows only:
 *  • Sign in — email/phone + password OR Google
 *  • Sign up — phone (SMS OTP) OR email (email OTP) OR Google → set name/password
 *  • Forgot password — channel (phone/email) → OTP → new password
 *
 * Google is a full-page OAuth redirect and produces a complete profile on the
 * server side (see auth/callback/route.ts) — no "finish setup" follow-up.
 *
 * All copy is `next-intl`-driven (`auth` namespace, en + am). Server failures are
 * rendered from their `code` (`auth.errors.<code>`), never from the server's
 * English sentence — that is only the fallback when a code is missing.
 */
export function AuthModalHost({ googleEnabled = false }: { googleEnabled?: boolean }) {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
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

  /** Localised copy for a failed action; falls back to the server's English. */
  const errText = (res: AuthResult, fallback: AuthErrorCode = 'generic'): string =>
    res.code
      ? t(`errors.${res.code}`, { min: MIN_PASSWORD_LENGTH })
      : res.error ?? t(`errors.${fallback}`, { min: MIN_PASSWORD_LENGTH });

  const codeText = (code: AuthErrorCode): string =>
    t(`errors.${code}`, { min: MIN_PASSWORD_LENGTH });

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
    setLoading(true);
    setError(null);
    const next = pathname && /^\/(?!\/)/.test(pathname) ? pathname : '/';
    // `callbackURL` is where Better Auth sends the browser AFTER it has completed
    // the provider round trip and set the session cookie — not the provider's
    // `redirect_uri`, which is `/api/auth/callback/google` and is registered with
    // Google, not passed from here. Our own /auth/callback route still runs; its
    // remaining job is profile reconciliation, not the code exchange.
    const callbackURL = `/${locale}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error: oErr } = await authClient.signIn.social({ provider: 'google', callbackURL });
    if (oErr) {
      setLoading(false);
      setError(t('googleFailed'));
    }
    // On success the browser navigates to Google; nothing else to do here.
  }

  // ── Sign in (password) ─────────────────────────────────────────────────────
  async function submitSignIn() {
    if (!detectIdentifier(identifier)) {
      setError(codeText('invalid_identifier'));
      return;
    }
    setLoading(true);
    setError(null);
    const res = await signInWithPassword(identifier.trim(), password);
    if (!res.success || !res.user) {
      setLoading(false);
      setError(errText(res, 'invalid_credentials'));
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
    else setError(errText(res, 'send_failed'));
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
      setError(errText(res, 'invalid_code'));
      return;
    }
    setPendingUserId(res.user.id as string);
    setStep('reg_details');
  }

  async function submitRegDetails() {
    if (!pendingUserId) return;
    const pwErr = passwordErrorCode(password);
    if (pwErr) {
      setError(codeText(pwErr));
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
    else setError(errText(res));
  }

  // ── Forgot password (channel → OTP → new password) ─────────────────────────
  async function submitForgotStart() {
    setLoading(true);
    setError(null);
    const res = await startPasswordReset(forgotChannel, identifier.trim());
    setLoading(false);
    if (res.success) setStep('forgot_otp');
    else setError(errText(res, 'send_failed'));
  }

  async function submitForgotOtp() {
    setLoading(true);
    setError(null);
    const res = await verifyResetOtp(forgotChannel, identifier.trim(), otp.trim());
    setLoading(false);
    if (!res.success || !res.user) {
      setError(errText(res, 'invalid_code'));
      return;
    }
    setPendingUserId(res.user.id as string);
    setStep('forgot_newpw');
  }

  async function submitForgotNewPw() {
    if (!pendingUserId) return;
    const pwErr = passwordErrorCode(password);
    if (pwErr) {
      setError(codeText(pwErr));
      return;
    }
    setLoading(true);
    setError(null);
    const res = await setNewPassword(password);
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(errText(res));
  }

  const title =
    step === 'signin'
      ? reason ?? t('signIn')
      : step.startsWith('reg_')
        ? t('createAccount')
        : step.startsWith('forgot_')
          ? t('resetPassword')
          : reason ?? t('signIn');

  const otpTarget =
    regIdentifier || (regChannel === 'phone' ? t('yourPhone') : t('yourEmail'));

  const description = (() => {
    switch (step) {
      case 'signin':
        return googleEnabled ? t('signInSubtitle') : t('signInSubtitleNoGoogle');
      case 'reg_channel':
        return t('registerSubtitle');
      case 'reg_otp':
        return t('otpSubtitle', { target: otpTarget });
      case 'reg_details':
        return t('detailsSubtitle');
      case 'forgot_start':
        return t('forgotSubtitle');
      case 'forgot_otp':
        return t('resetOtpSubtitle');
      case 'forgot_newpw':
        return t('newPasswordSubtitle');
    }
  })();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" closeLabel={tCommon('close')}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* SIGN IN */}
          {step === 'signin' && (
            <>
              <Input
                autoFocus
                placeholder={t('identifierPlaceholder')}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <Input
                type="password"
                placeholder={t('passwordPlaceholder')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && identifier && password && submitSignIn()}
              />
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="md"
                  className="text-xs text-muted-foreground"
                  onClick={() => {
                    setIdentifier('');
                    setStep('forgot_start');
                  }}
                >
                  {t('forgotLink')}
                </Button>
              </div>
              <Button className="w-full" disabled={loading || !identifier || !password} onClick={submitSignIn}>
                {loading ? t('signingIn') : t('signInAction')}
              </Button>

              {googleEnabled && (
                <>
                  <Divider label={t('or')} />

                  <Button variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                    {t('google')}
                  </Button>
                </>
              )}

              <div className="pt-1 text-center text-sm text-muted-foreground">
                {t('newHere')}{' '}
                <Button variant="brand-link" size="md" className="px-1 font-medium" onClick={() => setStep('reg_channel')}>
                  {t('createAccountLink')}
                </Button>
              </div>
            </>
          )}

          {/* REGISTER — channel + identifier */}
          {step === 'reg_channel' && (
            <>
              <ChannelPicker
                value={regChannel}
                onChange={setRegChannel}
                phoneLabel={t('phone')}
                emailLabel={t('email')}
                groupLabel={t('channelLabel')}
              />
              <Input
                autoFocus
                type={regChannel === 'phone' ? 'tel' : 'email'}
                inputMode={regChannel === 'phone' ? 'tel' : 'email'}
                placeholder={regChannel === 'phone' ? t('phonePlaceholder') : t('emailPlaceholder')}
                value={regIdentifier}
                onChange={(e) => setRegIdentifier(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && regIdentifier.trim() && submitRegChannel()}
              />
              <Button className="w-full" disabled={loading || !regIdentifier.trim()} onClick={submitRegChannel}>
                {loading ? t('sending') : t('sendCode')}
              </Button>

              {googleEnabled && (
                <>
                  <Divider label={t('or')} />
                  <Button variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                    {t('google')}
                  </Button>
                </>
              )}

              <BackLink onClick={() => setStep('signin')} label={t('backToSignIn')} />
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
              backLabel={regChannel === 'phone' ? t('changePhone') : t('changeEmail')}
              placeholder={t('otpPlaceholder')}
              verifyLabel={t('verify')}
              verifyingLabel={t('verifying')}
            />
          )}

          {/* REGISTER — details */}
          {step === 'reg_details' && (
            <>
              <Input autoFocus placeholder={t('fullName')} value={name} onChange={(e) => setName(e.target.value)} />
              <Input
                type="password"
                placeholder={t('passwordCreatePlaceholder', { min: MIN_PASSWORD_LENGTH })}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button className="w-full" disabled={loading || !name.trim() || !password} onClick={submitRegDetails}>
                {loading ? t('creating') : t('createAccountAction')}
              </Button>
            </>
          )}

          {/* FORGOT — start */}
          {step === 'forgot_start' && (
            <>
              <ChannelPicker
                value={forgotChannel}
                onChange={setForgotChannel}
                phoneLabel={t('phone')}
                emailLabel={t('email')}
                groupLabel={t('channelLabel')}
              />
              <Input
                autoFocus
                placeholder={forgotChannel === 'phone' ? t('phonePlaceholder') : t('emailPlaceholder')}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <Button className="w-full" disabled={loading || !identifier.trim()} onClick={submitForgotStart}>
                {loading ? t('sending') : t('sendResetCode')}
              </Button>
              <BackLink onClick={() => setStep('signin')} label={t('backToSignIn')} />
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
              backLabel={t('change')}
              placeholder={t('otpPlaceholder')}
              verifyLabel={t('verify')}
              verifyingLabel={t('verifying')}
            />
          )}

          {/* FORGOT — new password */}
          {step === 'forgot_newpw' && (
            <>
              <Input
                autoFocus
                type="password"
                placeholder={t('newPasswordPlaceholder', { min: MIN_PASSWORD_LENGTH })}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && password && submitForgotNewPw()}
              />
              <Button className="w-full" disabled={loading || !password} onClick={submitForgotNewPw}>
                {loading ? t('updating') : t('setNewPassword')}
              </Button>
            </>
          )}

          {error && (
            <p role="alert" aria-live="polite" className="text-center text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <span className="h-px flex-1 bg-border" />
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function OtpStep({
  otp,
  setOtp,
  loading,
  onSubmit,
  onBack,
  backLabel,
  placeholder,
  verifyLabel,
  verifyingLabel,
}: {
  otp: string;
  setOtp: (v: string) => void;
  loading: boolean;
  onSubmit: () => void;
  onBack: () => void;
  backLabel: string;
  placeholder: string;
  verifyLabel: string;
  verifyingLabel: string;
}) {
  return (
    <>
      <Input
        inputMode="numeric"
        autoFocus
        maxLength={6}
        placeholder={placeholder}
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => e.key === 'Enter' && otp.length >= 4 && onSubmit()}
      />
      <Button className="w-full" disabled={loading || otp.length < 4} onClick={onSubmit}>
        {loading ? verifyingLabel : verifyLabel}
      </Button>
      <BackLink onClick={onBack} label={backLabel} />
    </>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button variant="ghost" size="md" className="w-full text-xs text-muted-foreground" onClick={onClick}>
      {label}
    </Button>
  );
}

function ChannelPicker({
  value,
  onChange,
  phoneLabel,
  emailLabel,
  groupLabel,
}: {
  value: 'phone' | 'email';
  onChange: (next: 'phone' | 'email') => void;
  phoneLabel: string;
  emailLabel: string;
  groupLabel: string;
}) {
  return (
    <ChoiceGroup
      aria-label={groupLabel}
      value={[value]}
      onChange={([next]) => next && onChange(next)}
      choices={[
        { value: 'phone', label: phoneLabel },
        { value: 'email', label: emailLabel },
      ]}
    />
  );
}
