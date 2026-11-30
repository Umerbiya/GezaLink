'use client';

import { useTranslations } from 'next-intl';

import { LogOut } from 'lucide-react';
import { authClient } from '@Gezalink/auth/client';
import { Button } from '@/components/ui/button';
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
    <Button
      variant="ghost"
      size="md"
      onClick={onSignOut}
      className={
        className ??
        'w-full justify-start text-muted-foreground hover:bg-danger-bg hover:text-danger-text'
      }
    >
      <LogOut aria-hidden /> {t('signOut')}
    </Button>
  );
}
