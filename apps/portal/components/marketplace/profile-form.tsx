'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { updateTenantProfile, requestAccountDeletion } from '@Gezalink/api/public/tenant-account';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';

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
  const [email, setEmail] = useState(initialEmail);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const dirty = name.trim() !== fullName || email.trim() !== initialEmail;

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    const res = await updateTenantProfile(id, name.trim(), email.trim());
    setSaving(false);
    if (res.error) {
      setError(
        res.error === 'EMAIL_IN_USE'
          ? t('emailInUse')
          : res.error === 'INVALID_EMAIL'
            ? t('emailInvalid')
            : t('saveError'),
      );
    } else {
      setSaved(true);
      router.refresh();
    }
  };

  const del = async () => {
    setDeleting(true);
    const res = await requestAccountDeletion(id);
    if (res.error) {
      setDeleting(false);
      setError(t('deleteError'));
      return;
    }
    // The account-deletion request has already succeeded; signing out must not be
    // allowed to fail the flow and leave the user on a page for a deleted account.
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
          <Input
            type="email"
            inputMode="email"
            placeholder={t('emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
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

      <div className="border-t border-border pt-6">
        <h2 className="text-sm font-semibold text-destructive">{t('deleteTitle')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('deleteBody')}
        </p>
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
      </div>
    </div>
  );
}
