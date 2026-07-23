'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { createBrowserClient } from '@supabase/ssr';
import { updateTenantProfile, requestAccountDeletion } from '@Gezalink/api/public/tenant-account';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';

export function ProfileForm({
  id,
  fullName,
  phone,
}: {
  id: string;
  fullName: string;
  phone: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(fullName);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    const res = await updateTenantProfile(id, name.trim());
    setSaving(false);
    if (res.error) setError('Could not save. Please try again.');
    else {
      setSaved(true);
      router.refresh();
    }
  };

  const del = async () => {
    setDeleting(true);
    const res = await requestAccountDeletion(id);
    if (res.error) {
      setDeleting(false);
      setError('Could not delete your account. Please contact support.');
      return;
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && anon) await createBrowserClient(url, anon).auth.signOut();
    useAuthStore.getState().setUser(null);
    router.push('/');
    router.refresh();
  };

  return (
    <div className="max-w-md space-y-8">
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-sm font-medium">Full name</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Phone</label>
          <Input value={phone} disabled />
          <p className="mt-1 text-xs text-muted-foreground">Your verified phone number can’t be changed here.</p>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={saving || !name.trim() || name.trim() === fullName}>
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-muted-foreground">
              <Check className="size-4 text-primary" /> Saved
            </span>
          )}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <div className="border-t border-border pt-6">
        <h2 className="text-sm font-semibold text-destructive">Delete account</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Your profile is anonymised and you’re signed out. This can’t be undone.
        </p>
        {!confirming ? (
          <Button variant="outline" className="mt-3" onClick={() => setConfirming(true)}>
            Delete my account
          </Button>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <Button variant="destructive" onClick={del} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Yes, delete'}
            </Button>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={deleting}>
              Cancel
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
