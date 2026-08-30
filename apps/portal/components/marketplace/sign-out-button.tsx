'use client';

import { useTranslations } from 'next-intl';

import { LogOut } from 'lucide-react';
import { createBrowserClient } from '@supabase/ssr';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { resetSyncMarker } from '@/lib/sync/orchestrator';

export function SignOutButton({ className }: { className?: string }) {
  const t = useTranslations('common');
  const router = useRouter();

  const onSignOut = async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && anon) {
      const supabase = createBrowserClient(url, anon);
      await supabase.auth.signOut();
    }
    useAuthStore.getState().setUser(null);
    resetSyncMarker();
    router.push('/');
    router.refresh();
  };

  return (
    <button
      type="button"
      onClick={onSignOut}
      className={
        className ??
        'flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-destructive'
      }
    >
      <LogOut className="size-4" /> {t('signOut')}
    </button>
  );
}
