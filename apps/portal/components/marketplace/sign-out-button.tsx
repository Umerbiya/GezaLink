'use client';

import { useTranslations } from 'next-intl';

import { LogOut } from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { resetSyncMarker } from '@/lib/sync/orchestrator';

export function SignOutButton({ className }: { className?: string }) {
  const t = useTranslations('common');
  const router = useRouter();

  const onSignOut = async () => {
    await authClient.signOut().catch(() => undefined);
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
        'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      }
    >
      <LogOut className="size-4" aria-hidden /> {t('signOut')}
    </button>
  );
}
