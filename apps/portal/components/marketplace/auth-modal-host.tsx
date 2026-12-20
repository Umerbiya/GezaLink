'use client';

import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Check } from 'lucide-react';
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
import { OtpInput, OTP_LENGTH } from '@/components/marketplace/otp-input';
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

/** How long "Resend code" stays disabled after a code goes out. */
const RESEND_SECONDS = 30;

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
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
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
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the modal resets to the requested mode each time it opens
    setStep(START_STEP[storeMode]);
    setLoading(false);
    setError(null);
    setIdentifier('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setNotice(null);
    setCooldown(0);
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

  /**
   * Every move between steps goes through here so nothing typed on one screen is still
   * sitting in a field on the next: the sign-in password used to survive into the
   * create-account and reset forms, which then showed up pre-filled.
   */
  function goTo(next: Step) {
    setStep(next);
    setError(null);
    setNotice(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setOtp('');
    setPendingUserId((prev) => (next === 'reg_details' || next === 'forgot_newpw' ? prev : null));
  }

  // Resend countdown: one tick a second while it is running.
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  // A code can be submitted by the last digit AND by the button; never twice at once.
  const submitting = useRef(false);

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
    if (res.success) {
      goTo('reg_otp');
      setCooldown(RESEND_SECONDS);
    } else setError(errText(res, 'send_failed'));
  }

  async function submitRegOtp(code: string) {
    if (submitting.current || code.length < OTP_LENGTH) return;
    submitting.current = true;
    setLoading(true);
    setError(null);
    const value = regIdentifier.trim();
    const res =
      regChannel === 'phone'
        ? await verifyOtpAction(value, code)
        : await verifyEmailRegistrationOtp(value, code);
    setLoading(false);
    submitting.current = false;
    if (!res.success || !res.user) {
      setOtp('');
      setError(errText(res, 'invalid_code'));
      return;
    }
    const uid = res.user.id as string;
    goTo('reg_details');
    setPendingUserId(uid);
  }

  async function resendRegCode() {
    if (cooldown > 0 || loading) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    const value = regIdentifier.trim();
    const res =
      regChannel === 'phone'
        ? await startPhoneRegistration(value)
        : await startEmailRegistration(value);
    setLoading(false);
    setOtp('');
    if (res.success) {
      setCooldown(RESEND_SECONDS);
      setNotice(t('codeResent'));
    } else setError(errText(res, 'send_failed'));
  }

  /** The password the person typed, checked the same way for create and reset. */
  function checkPasswords(): boolean {
    const pwErr = passwordErrorCode(password);
    if (pwErr) {
      setError(codeText(pwErr));
      return false;
    }
    if (password !== confirmPassword) {
      setError(codeText('password_mismatch'));
      return false;
    }
    return true;
  }

  async function submitRegDetails() {
    if (!pendingUserId) return;
    if (!checkPasswords()) return;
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
    if (res.success) {
      goTo('forgot_otp');
      setCooldown(RESEND_SECONDS);
    } else setError(errText(res, 'send_failed'));
  }

  async function submitForgotOtp(code: string) {
    if (submitting.current || code.length < OTP_LENGTH) return;
    submitting.current = true;
    setLoading(true);
    setError(null);
    const res = await verifyResetOtp(forgotChannel, identifier.trim(), code);
    setLoading(false);
    submitting.current = false;
    if (!res.success || !res.user) {
      setOtp('');
      setError(errText(res, 'invalid_code'));
      return;
    }
    const uid = res.user.id as string;
    goTo('forgot_newpw');
    setPendingUserId(uid);
  }

  async function resendResetCode() {
    if (cooldown > 0 || loading) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    const res = await startPasswordReset(forgotChannel, identifier.trim());
    setLoading(false);
    setOtp('');
    if (res.success) {
      setCooldown(RESEND_SECONDS);
      setNotice(t('codeResent'));
    } else setError(errText(res, 'send_failed'));
  }

  async function submitForgotNewPw() {
    if (!pendingUserId) return;
    if (!checkPasswords()) return;
    setLoading(true);
    setError(null);
    const res = await setNewPassword(password);
    setLoading(false);
    if (res.success) await finish(pendingUserId);
    else setError(errText(res));
  }

  /** One `<form>` per step: Enter submits, and password managers see a real form. */
  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    switch (step) {
      case 'signin':
        if (identifier && password) void submitSignIn();
        break;
      case 'reg_channel':
        if (regIdentifier.trim()) void submitRegChannel();
        break;
      case 'reg_otp':
        void submitRegOtp(otp);
        break;
      case 'reg_details':
        if (name.trim() && password && confirmPassword) void submitRegDetails();
        break;
      case 'forgot_start':
        if (identifier.trim()) void submitForgotStart();
        break;
      case 'forgot_otp':
        void submitForgotOtp(otp);
        break;
      case 'forgot_newpw':
        if (password && confirmPassword) void submitForgotNewPw();
        break;
    }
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
        return t('otpSubtitle', { target: identifier.trim() || (forgotChannel === 'phone' ? t('yourPhone') : t('yourEmail')) });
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

        <form onSubmit={onSubmit} noValidate className="space-y-3">
          {/* SIGN IN */}
          {step === 'signin' && (
            <>
              <Input
                autoFocus
                name="username"
                autoComplete="username"
                aria-label={t('identifierPlaceholder')}
                placeholder={t('identifierPlaceholder')}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <PasswordField
                name="current-password"
                autoComplete="current-password"
                placeholder={t('passwordPlaceholder')}
                value={password}
                onChange={setPassword}
                show={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                showLabel={t('showPassword')}
                hideLabel={t('hidePassword')}
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="md"
                  className="text-xs text-muted-foreground"
                  onClick={() => {
                    setIdentifier('');
                    goTo('forgot_start');
                  }}
                >
                  {t('forgotLink')}
                </Button>
              </div>
              <Button type="submit" className="w-full" disabled={loading || !identifier || !password}>
                {loading ? t('signingIn') : t('signInAction')}
              </Button>

              {googleEnabled && (
                <>
                  <Divider label={t('or')} />

                  <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                    {t('google')}
                  </Button>
                </>
              )}

              <div className="pt-1 text-center text-sm text-muted-foreground">
                {t('newHere')}{' '}
                <Button
                  type="button"
                  variant="brand-link"
                  size="md"
                  className="px-1 font-medium"
                  onClick={() => goTo('reg_channel')}
                >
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
                onChange={(c) => {
                  setRegChannel(c);
                  setRegIdentifier('');
                  setError(null);
                }}
                phoneLabel={t('phone')}
                emailLabel={t('email')}
                groupLabel={t('channelLabel')}
              />
              <Input
                autoFocus
                key={regChannel}
                name={regChannel === 'phone' ? 'tel' : 'email'}
                type={regChannel === 'phone' ? 'tel' : 'email'}
                inputMode={regChannel === 'phone' ? 'tel' : 'email'}
                autoComplete={regChannel === 'phone' ? 'tel' : 'email'}
                aria-label={regChannel === 'phone' ? t('phone') : t('email')}
                placeholder={regChannel === 'phone' ? t('phonePlaceholder') : t('emailPlaceholder')}
                value={regIdentifier}
                onChange={(e) => setRegIdentifier(e.target.value)}
              />
              <Button type="submit" className="w-full" disabled={loading || !regIdentifier.trim()}>
                {loading ? t('sending') : t('sendCode')}
              </Button>

              {googleEnabled && (
                <>
                  <Divider label={t('or')} />
                  <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={signInWithGoogle}>
                    {t('google')}
                  </Button>
                </>
              )}

              <BackLink onClick={() => goTo('signin')} label={t('backToSignIn')} />
            </>
          )}

          {/* REGISTER — otp */}
          {step === 'reg_otp' && (
            <OtpStep
              otp={otp}
              setOtp={(v) => {
                setOtp(v);
                if (error) setError(null);
              }}
              loading={loading}
              invalid={!!error}
              onComplete={submitRegOtp}
              onBack={() => goTo('reg_channel')}
              backLabel={regChannel === 'phone' ? t('changePhone') : t('changeEmail')}
              codeLabel={t('otpLabel')}
              verifyLabel={t('verify')}
              verifyingLabel={t('verifying')}
              cooldown={cooldown}
              onResend={resendRegCode}
              resendLabel={t('resendCode')}
              resendInLabel={t('resendIn', { seconds: cooldown })}
            />
          )}

          {/* REGISTER — details */}
          {step === 'reg_details' && (
            <>
              <Input
                autoFocus
                name="name"
                autoComplete="name"
                aria-label={t('fullName')}
                placeholder={t('fullName')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <PasswordField
                name="new-password"
                autoComplete="new-password"
                placeholder={t('passwordCreatePlaceholder', { min: MIN_PASSWORD_LENGTH })}
                value={password}
                onChange={setPassword}
                show={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                showLabel={t('showPassword')}
                hideLabel={t('hidePassword')}
              />
              <PasswordFeedback
                password={password}
                confirm={confirmPassword}
                min={MIN_PASSWORD_LENGTH}
                lengthLabel={t('passwordRuleLength', { min: MIN_PASSWORD_LENGTH })}
                matchLabel={t('passwordsMatch')}
              />
              <PasswordField
                name="confirm-password"
                autoComplete="new-password"
                placeholder={t('confirmPasswordPlaceholder')}
                value={confirmPassword}
                onChange={setConfirmPassword}
                show={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                showLabel={t('showPassword')}
                hideLabel={t('hidePassword')}
                hideToggle
              />
              <Button type="submit" className="w-full" disabled={loading || !name.trim() || !password || !confirmPassword}>
                {loading ? t('creating') : t('createAccountAction')}
              </Button>
            </>
          )}

          {/* FORGOT — start */}
          {step === 'forgot_start' && (
            <>
              <ChannelPicker
                value={forgotChannel}
                onChange={(c) => {
                  setForgotChannel(c);
                  setIdentifier('');
                  setError(null);
                }}
                phoneLabel={t('phone')}
                emailLabel={t('email')}
                groupLabel={t('channelLabel')}
              />
              <Input
                autoFocus
                key={forgotChannel}
                name={forgotChannel === 'phone' ? 'tel' : 'email'}
                type={forgotChannel === 'phone' ? 'tel' : 'email'}
                inputMode={forgotChannel === 'phone' ? 'tel' : 'email'}
                autoComplete={forgotChannel === 'phone' ? 'tel' : 'email'}
                aria-label={forgotChannel === 'phone' ? t('phone') : t('email')}
                placeholder={forgotChannel === 'phone' ? t('phonePlaceholder') : t('emailPlaceholder')}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
              <Button type="submit" className="w-full" disabled={loading || !identifier.trim()}>
                {loading ? t('sending') : t('sendResetCode')}
              </Button>
              <BackLink onClick={() => goTo('signin')} label={t('backToSignIn')} />
            </>
          )}

          {/* FORGOT — otp */}
          {step === 'forgot_otp' && (
            <OtpStep
              otp={otp}
              setOtp={(v) => {
                setOtp(v);
                if (error) setError(null);
              }}
              loading={loading}
              invalid={!!error}
              onComplete={submitForgotOtp}
              onBack={() => goTo('forgot_start')}
              backLabel={forgotChannel === 'phone' ? t('changePhone') : t('changeEmail')}
              codeLabel={t('otpLabel')}
              verifyLabel={t('verify')}
              verifyingLabel={t('verifying')}
              cooldown={cooldown}
              onResend={resendResetCode}
              resendLabel={t('resendCode')}
              resendInLabel={t('resendIn', { seconds: cooldown })}
            />
          )}

          {/* FORGOT — new password */}
          {step === 'forgot_newpw' && (
            <>
              <PasswordField
                autoFocus
                name="new-password"
                autoComplete="new-password"
                placeholder={t('newPasswordPlaceholder', { min: MIN_PASSWORD_LENGTH })}
                value={password}
                onChange={setPassword}
                show={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                showLabel={t('showPassword')}
                hideLabel={t('hidePassword')}
              />
              <PasswordFeedback
                password={password}
                confirm={confirmPassword}
                min={MIN_PASSWORD_LENGTH}
                lengthLabel={t('passwordRuleLength', { min: MIN_PASSWORD_LENGTH })}
                matchLabel={t('passwordsMatch')}
              />
              <PasswordField
                name="confirm-password"
                autoComplete="new-password"
                placeholder={t('confirmPasswordPlaceholder')}
                value={confirmPassword}
                onChange={setConfirmPassword}
                show={showPassword}
                onToggleShow={() => setShowPassword((v) => !v)}
                showLabel={t('showPassword')}
                hideLabel={t('hidePassword')}
                hideToggle
              />
              <Button type="submit" className="w-full" disabled={loading || !password || !confirmPassword}>
                {loading ? t('updating') : t('setNewPassword')}
              </Button>
            </>
          )}

          {notice && !error && (
            <p role="status" aria-live="polite" className="text-center text-sm text-muted-foreground">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" aria-live="polite" className="text-center text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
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
  invalid,
  onComplete,
  onBack,
  backLabel,
  codeLabel,
  verifyLabel,
  verifyingLabel,
  cooldown,
  onResend,
  resendLabel,
  resendInLabel,
}: {
  otp: string;
  setOtp: (v: string) => void;
  loading: boolean;
  invalid: boolean;
  onComplete: (code: string) => void;
  onBack: () => void;
  backLabel: string;
  codeLabel: string;
  verifyLabel: string;
  verifyingLabel: string;
  cooldown: number;
  onResend: () => void;
  resendLabel: string;
  resendInLabel: string;
}) {
  return (
    <>
      <OtpInput
        label={codeLabel}
        value={otp}
        onChange={setOtp}
        onComplete={onComplete}
        disabled={loading}
        invalid={invalid}
      />
      <Button type="submit" className="w-full" disabled={loading || otp.length < OTP_LENGTH}>
        {loading ? verifyingLabel : verifyLabel}
      </Button>
      <div className="flex items-center justify-between">
        <Button type="button" variant="ghost" size="md" className="text-xs text-muted-foreground" onClick={onBack}>
          {backLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="md"
          className="text-xs text-muted-foreground"
          disabled={cooldown > 0 || loading}
          onClick={onResend}
        >
          {cooldown > 0 ? resendInLabel : resendLabel}
        </Button>
      </div>
    </>
  );
}

/** A password box with a show / hide toggle. `hideToggle` keeps a confirm box in step with the first one. */
function PasswordField({
  name,
  autoComplete,
  placeholder,
  value,
  onChange,
  show,
  onToggleShow,
  showLabel,
  hideLabel,
  autoFocus,
  hideToggle = false,
}: {
  name: string;
  autoComplete: 'current-password' | 'new-password';
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggleShow: () => void;
  showLabel: string;
  hideLabel: string;
  autoFocus?: boolean;
  hideToggle?: boolean;
}) {
  return (
    <div className="relative">
      <Input
        autoFocus={autoFocus}
        name={name}
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={hideToggle ? undefined : 'pr-10'}
      />
      {!hideToggle && (
        <Button
          type="button"
          variant="ghost"
          size="icon-md"
          onClick={onToggleShow}
          aria-label={show ? hideLabel : showLabel}
          aria-pressed={show}
          className="absolute inset-y-0 right-0 text-muted-foreground hover:bg-transparent hover:text-foreground"
        >
          {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </Button>
      )}
    </div>
  );
}

/** Live rules under the new-password box: the length rule, and "match" once the confirm box has text. */
function PasswordFeedback({
  password,
  confirm,
  min,
  lengthLabel,
  matchLabel,
}: {
  password: string;
  confirm: string;
  min: number;
  lengthLabel: string;
  matchLabel: string;
}) {
  if (!password && !confirm) return null;
  const lengthOk = password.length >= min;
  const matches = !!confirm && password === confirm;
  return (
    <ul className="space-y-1 text-xs" aria-live="polite">
      <Rule ok={lengthOk} label={lengthLabel} />
      {confirm && <Rule ok={matches} label={matchLabel} />}
    </ul>
  );
}

function Rule({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className={ok ? 'flex items-center gap-1.5 text-primary' : 'flex items-center gap-1.5 text-muted-foreground'}>
      <Check className={ok ? 'size-3' : 'size-3 opacity-30'} aria-hidden />
      {label}
    </li>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button type="button" variant="ghost" size="md" className="w-full text-xs text-muted-foreground" onClick={onClick}>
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
