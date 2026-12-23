'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { updateMemberProfile } from '@Gezalink/api/public/member-account';
import { deleteMyAccountAction } from '@Gezalink/api/modules/identity/actions';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * R2.5 (AUD-006): what the change-email call answered, as a message key. `email_in_use` and `invalid_email` come from the guard in
 * `packages/auth`; Better Auth's own "Email is the same" has no code. Anything else is the generic failure.
 */
export function emailChangeErrorKey(message: string | undefined, code?: string) {
  if (code === 'invalid_password') return 'emailWrongPassword';
  if (code === 'invalid_code') return 'emailWrongCode';
  if (code === 'rate_limited') return 'emailRateLimited';
  if (message === 'reauth_required') return 'emailReauth';
  if (message === 'email_in_use') return 'emailInUse';
  if (message === 'invalid_email') return 'emailInvalid';
  if (message && /same/i.test(message)) return 'emailSame';
  return 'emailChangeError';
}

export function ProfileForm({
  id,
  fullName,
  phone,
  email: initialEmail = '',
}: {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
}) {
  const t = useTranslations('profileForm');
  const router = useRouter();
  const [name, setName] = useState(fullName);
  const locale = useLocale();
  const [newEmail, setNewEmail] = useState('');
  const [changing, setChanging] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  // Asked only when the server says so: an account whose current email is unproven proves itself before changing it.
  const [proofKind, setProofKind] = useState<'password' | 'code' | null>(null);
  const [proof, setProof] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<'email' | 'phone' | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);

  const dirty = name.trim() !== fullName;

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    const res = await updateMemberProfile(id, name.trim());
    setSaving(false);
    if (res.error) {
      setError(t(res.error === 'INVALID_NAME' ? 'nameInvalid' : 'saveError'));
    } else {
      setSaved(true);
      router.refresh();
    }
  };

  /** A code to the email or phone the account already has, for an account with no password. */
  const sendProofCode = async () => {
    const res = await authClient.$fetch<{ channel: 'email' | 'phone' }>('/identity-proof/send-code', { method: 'POST', body: {} }).catch(() => null);
    if (!res?.data) return setEmailError(t(emailChangeErrorKey(res?.error?.message, (res?.error as { code?: string } | null | undefined)?.code)));
    setProofKind('code');
    setProof('');
    setCodeSentTo(res.data.channel);
  };

  /** The address is never written here: Better Auth mails a link to the NEW address and nothing moves until it is opened. */
  const changeEmail = async () => {
    const wanted = newEmail.trim().toLowerCase();
    setEmailSent(false);
    setEmailError(null);
    if (!EMAIL_RE.test(wanted)) return setEmailError(t('emailInvalid'));
    if (wanted === initialEmail.toLowerCase()) return setEmailError(t('emailSame'));
    setChanging(true);
    const given = proofKind && proof ? { [proofKind === 'password' ? 'currentPassword' : 'identityCode']: proof.trim() } : {};
    const res = await authClient.changeEmail({ newEmail: wanted, callbackURL: `/${locale}/account/profile`, ...given }).catch(() => null);
    if (res?.error?.code === 'password_required') {
      setChanging(false);
      return setProofKind('password');
    }
    if (res?.error?.code === 'code_required') {
      await sendProofCode();
      return setChanging(false);
    }
    setChanging(false);
    if (!res || res.error) return setEmailError(t(emailChangeErrorKey(res?.error?.message, res?.error?.code)));
    setProofKind(null);
    setProof('');
    setCodeSentTo(null);
    setNewEmail('');
    setEmailSent(true);
  };

  /**
   * R3.1: the account is deleted by the server in one step (listings, plan, personal details, login). `REAUTH_REQUIRED` asks for the password
   * (the dialog opens the five-minute window and calls this again); anything else is the generic failure.
   */
  const del = async (): Promise<void> => {
    setDeleting(true);
    setError(null);
    const res = await deleteMyAccountAction({});
    if (res.error) {
      setDeleting(false);
      if (res.error.code === 'REAUTH_REQUIRED') return setReauthOpen(true);
      setError(t('deleteError'));
      return;
    }
    // The deletion has already succeeded and the server has removed the login; signing out here only makes the browser forget it, and must not
    // be allowed to fail the flow and leave the person on a page for a deleted account.
    await authClient.signOut().catch(() => undefined);
    useAuthStore.getState().setUser(null);
    router.push('/');
    router.refresh();
  };

  return (
    <div className="max-w-md space-y-8">
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-sm font-medium">{t('fullName')}</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">{t('phone')}</label>
          <Input value={phone} disabled />
          <p className="mt-1 text-xs text-muted-foreground">{t('phoneHint')}</p>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">{t('email')}</label>
          <Input type="email" value={initialEmail} placeholder={t('emailNone')} disabled readOnly />
          <p className="mt-1 text-xs text-muted-foreground">{t('emailHint')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={saving || !name.trim() || !dirty}>
            {saving ? t('saving') : t('saveChanges')}
          </Button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-muted-foreground">
              <Check className="size-4 text-primary" /> {t('saved')}
            </span>
          )}
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>

      <div className="space-y-3 border-t border-border pt-6">
        <label className="block text-sm font-medium" htmlFor="new-email">{t('newEmail')}</label>
        <div className="flex items-center gap-3">
          <Input
            id="new-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={t('emailPlaceholder')}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
          />
          <Button variant="outline" onClick={changeEmail} disabled={changing || !newEmail.trim() || (proofKind !== null && !proof.trim())}>
            {changing ? t('emailChanging') : t('emailChangeButton')}
          </Button>
        </div>
        {proofKind && (
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="email-proof">
              {t(proofKind === 'password' ? 'emailProofPassword' : codeSentTo === 'phone' ? 'emailProofCodePhone' : 'emailProofCodeEmail')}
            </label>
            <Input
              id="email-proof"
              type={proofKind === 'password' ? 'password' : 'text'}
              inputMode={proofKind === 'code' ? 'numeric' : undefined}
              autoComplete={proofKind === 'password' ? 'current-password' : 'one-time-code'}
              value={proof}
              onChange={(e) => setProof(e.target.value)}
            />
            {proofKind === 'code' && (
              <Button variant="link" className="mt-1 h-auto p-0 text-xs" onClick={sendProofCode}>
                {t('emailResendCode')}
              </Button>
            )}
          </div>
        )}
        {emailSent && (
          <Alert>
            <AlertDescription>{t('emailChangeSent')}</AlertDescription>
          </Alert>
        )}
        {emailError && (
          <Alert variant="destructive">
            <AlertDescription>{emailError}</AlertDescription>
          </Alert>
        )}
      </div>

      <div className="border-t border-border pt-6">
        <h2 className="text-sm font-semibold text-destructive">{t('deleteTitle')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('deleteBody')}
        </p>
        {confirming && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>{t('deleteWhat1')}</li>
            <li>{t('deleteWhat2')}</li>
            <li>{t('deleteWhat3')}</li>
            <li>{t('deleteWhat4')}</li>
          </ul>
        )}
        {!confirming ? (
          <Button variant="outline" className="mt-3" onClick={() => setConfirming(true)}>
            {t('deleteButton')}
          </Button>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <Button variant="destructive" onClick={del} disabled={deleting}>
              {deleting ? t('deleting') : t('confirmDelete')}
            </Button>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={deleting}>
              {t('cancel')}
            </Button>
          </div>
        )}
        <PasswordReentryDialog
          open={reauthOpen}
          onOpenChange={setReauthOpen}
          title={t('deleteReauthTitle')}
          description={t('deleteReauthBody')}
          confirmLabel={t('deleteReauthConfirm')}
          onConfirmed={del}
        />
      </div>
    </div>
  );
}
