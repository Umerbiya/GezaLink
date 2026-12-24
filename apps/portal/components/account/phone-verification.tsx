'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { normalizeEthiopianPhone } from '@Gezalink/core-sdk';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/i18n/navigation';

type AuthFailure = { code?: string; message?: string; status?: number } | null | undefined;

/** What the send, confirm and proof-code calls answered, as a message key of `phoneVerify`. */
export function phoneErrorKey(error: AuthFailure) {
  const code = error?.code;
  if (code === 'PHONE_NUMBER_EXIST') return 'inUse';
  if (code === 'INVALID_OTP' || code === 'OTP_EXPIRED' || code === 'OTP_NOT_FOUND') return 'wrongCode';
  if (code === 'TOO_MANY_ATTEMPTS' || code === 'rate_limited' || error?.status === 429) return 'rateLimited';
  if (code === 'invalid_password') return 'wrongPassword';
  if (code === 'invalid_code') return 'wrongProofCode';
  if (code === 'no_proof_channel') return 'noChannel';
  if (/sign in again/i.test(error?.message ?? '')) return 'reauth';
  return 'failed';
}

type ProofKind = 'password' | 'code';

/**
 * dec-23 2.1: verify a phone number on the web, with the calls the app makes (`updatePhoneNumber: true` puts it on the signed-in
 * account). The server may first ask who you are (`password_required` / `code_required`), as in the app's `verify-otp-view.tsx`.
 */
export function PhoneVerification({ phone, verified }: { phone: string; verified: boolean }) {
  const t = useTranslations('phoneVerify');
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [number, setNumber] = useState(verified ? '' : phone);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [proofKind, setProofKind] = useState<ProofKind | null>(null);
  const [proof, setProof] = useState('');
  const [proofSentTo, setProofSentTo] = useState<'email' | 'phone'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = !verified || changing;

  const reset = () => {
    setSentTo(null);
    setCode('');
    setProofKind(null);
    setProof('');
    setError(null);
  };

  const sendCode = async () => {
    const wanted = normalizeEthiopianPhone(number);
    if (!wanted) return setError(t('invalid'));
    if (verified && wanted === normalizeEthiopianPhone(phone)) return setError(t('same'));
    setBusy(true);
    setError(null);
    const res = await authClient.phoneNumber.sendOtp({ phoneNumber: wanted }).catch(() => null);
    setBusy(false);
    if (!res || res.error) return setError(t(phoneErrorKey(res?.error)));
    setCode('');
    setSentTo(wanted);
  };

  /** A code to the email or phone the account already has, for an account with no password. */
  const sendProofCode = async () => {
    setError(null);
    const res = await authClient.$fetch<{ channel: 'email' | 'phone' }>('/identity-proof/send-code', { method: 'POST', body: {} }).catch(() => null);
    if (!res?.data) return setError(t(phoneErrorKey(res?.error as AuthFailure)));
    setProofKind('code');
    setProof('');
    setProofSentTo(res.data.channel);
  };

  const confirm = async () => {
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    const given = proofKind && proof ? { [proofKind === 'password' ? 'currentPassword' : 'identityCode']: proof.trim() } : {};
    const res = await authClient.phoneNumber
      .verify({ phoneNumber: sentTo, code: code.trim(), updatePhoneNumber: true, ...given })
      .catch(() => null);
    // Refused before the texted code was looked at, so the same code is sent again with the proof.
    if (res?.error?.code === 'password_required') setProofKind('password');
    else if (res?.error?.code === 'code_required') await sendProofCode();
    else if (!res || res.error) setError(t(phoneErrorKey(res?.error)));
    else {
      reset();
      setChanging(false);
      setNumber('');
      router.refresh();
    }
    setBusy(false);
  };

  return (
    <div id="phone" className="scroll-mt-24 space-y-3">
      <div>
        <p className="mb-1 text-sm font-medium">{t('label')}</p>
        {verified ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span dir="ltr">{phone}</span>
            <span className="flex items-center gap-1 text-muted-foreground">
              <Check aria-hidden className="size-4 text-primary" /> {t('verified')}
            </span>
            <Button variant="link" className="h-auto p-0 text-xs" onClick={() => { reset(); setChanging(!changing); }}>
              {changing ? t('cancel') : t('change')}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t('intro')}</p>
        )}
      </div>

      {open && (
        <>
          <div className="flex items-center gap-3">
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              aria-label={t('number')}
              placeholder="09…"
              value={number}
              onChange={(e) => { setNumber(e.target.value); reset(); }}
            />
            <Button variant="outline" onClick={sendCode} disabled={busy || !number.trim()}>
              {sentTo ? t('resend') : t('send')}
            </Button>
          </div>

          {sentTo && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium" htmlFor="phone-code">{t('code', { number: sentTo })}</label>
                <Input id="phone-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              {proofKind && (
                <div>
                  <label className="mb-1 block text-sm font-medium" htmlFor="phone-proof">
                    {t(proofKind === 'password' ? 'proofPassword' : proofSentTo === 'phone' ? 'proofCodePhone' : 'proofCodeEmail')}
                  </label>
                  <Input
                    id="phone-proof"
                    type={proofKind === 'password' ? 'password' : 'text'}
                    inputMode={proofKind === 'code' ? 'numeric' : undefined}
                    autoComplete={proofKind === 'password' ? 'current-password' : 'one-time-code'}
                    value={proof}
                    onChange={(e) => setProof(e.target.value)}
                  />
                  {proofKind === 'code' && (
                    <Button variant="link" className="mt-1 h-auto p-0 text-xs" onClick={sendProofCode}>{t('proofResend')}</Button>
                  )}
                </div>
              )}
              <Button onClick={confirm} disabled={busy || code.trim().length < 6 || (proofKind !== null && !proof.trim())}>
                {t('confirm')}
              </Button>
            </div>
          )}
        </>
      )}

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
