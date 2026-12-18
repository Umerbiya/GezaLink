'use client';

import { UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';
import { cn } from '@/lib/utils';

/**
 * Header auth entry, driven by the server-validated auth store.
 *   • guest → "Log in" (quiet text button, `lg` and up) and "Sign up" (the bar's one filled button);
 *     each opens the auth modal in-place on its own tab
 *   • signed in → outlined "Account" link to /account (label from `sm`, icon only below)
 *
 * A missing profile for a signed-in session is a server-side data error (the OAuth callback and OTP
 * flows both create the profile): the account page surfaces it, so the header doesn't gate on it.
 */
export function HeaderAuthButton({
  logInLabel,
  signUpLabel,
  accountLabel,
}: {
  logInLabel: string;
  signUpLabel: string;
  accountLabel: string;
}) {
  const t = useTranslations('auth');
  const userId = useAuthStore((s) => s.userId);
  const ready = useAuthStore((s) => s.ready);
  const openModal = useAuthModalStore((s) => s.openModal);

  // Until the session resolves, render a neutral placeholder to avoid a sign-up ↔ account flash for
  // already-signed-in users.
  if (!ready) {
    return <div className="h-10 w-20 animate-pulse rounded-full bg-muted lg:h-9 lg:w-36" aria-hidden />;
  }

  if (userId) {
    return (
      <Link
        href="/account"
        aria-label={accountLabel}
        className={cn(
          buttonVariants({ variant: 'outline' }),
          'size-10 gap-1.5 rounded-full p-0 text-sm font-semibold sm:w-auto sm:px-4 lg:h-9',
        )}
      >
        <UserRound className="size-4" aria-hidden />
        <span className="hidden sm:inline">{accountLabel}</span>
      </Link>
    );
  }

  const open = (mode: 'signin' | 'register') => openModal({ reason: t('signInReasonDefault'), mode });

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => open('signin')}
        className="hidden h-9 rounded-full px-3 text-sm font-medium text-foreground lg:inline-flex"
      >
        {logInLabel}
      </Button>
      <Button
        type="button"
        onClick={() => open('register')}
        className="h-10 rounded-full px-4 text-sm font-semibold hover:bg-brand-dark lg:h-9"
      >
        {signUpLabel}
      </Button>
    </>
  );
}
