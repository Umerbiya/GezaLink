'use client';

import { UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';
import { cn } from '@/lib/utils';

/**
 * Header auth entry, driven by the server-validated auth store. Two states:
 *   • signed-in (with tenant profile) → link to /account
 *   • guest → "Sign in" button that opens the auth modal in-place
 *
 * A missing profile for a signed-in session is a server-side data error (the
 * OAuth callback and OTP flows both create the profile) — the account page
 * surfaces it; we don't gate the header on it. The label collapses to an icon
 * (kept as the accessible name) below `sm` so the bar fits at 320px, and again
 * between `md` and `lg`, where the nav links, saved-homes and list-property
 * controls share the row.
 */
export function HeaderAuthButton({
  signInLabel,
  accountLabel,
}: {
  signInLabel: string;
  accountLabel: string;
}) {
  const t = useTranslations('auth');
  const userId = useAuthStore((s) => s.userId);
  const ready = useAuthStore((s) => s.ready);
  const openModal = useAuthModalStore((s) => s.openModal);

  // Until the session resolves, render a neutral placeholder to avoid a
  // sign-in ↔ account flash for already-signed-in users.
  if (!ready) {
    return <div className="h-10 w-10 animate-pulse rounded-full bg-muted sm:w-28 md:w-10 lg:w-28" aria-hidden />;
  }

  // Icon-only (square) except where the label fits: sm..md, and lg and up.
  const shape = 'size-10 p-0 sm:max-md:w-auto sm:max-md:px-4 lg:w-auto lg:px-4';
  const label = 'hidden sm:max-md:inline lg:inline';

  if (userId) {
    return (
      <Link
        href="/account"
        aria-label={accountLabel}
        className={cn(buttonVariants({ variant: 'outline' }), 'h-10 gap-1.5 rounded-full text-sm font-semibold', shape)}
      >
        <UserRound className="size-4" aria-hidden />
        <span className={label}>{accountLabel}</span>
      </Link>
    );
  }

  return (
    <Button
      type="button"
      onClick={() => openModal({ reason: t('signInReasonDefault') })}
      aria-label={signInLabel}
      className={cn('h-10 gap-1.5 rounded-full text-sm font-semibold hover:bg-brand-dark', shape)}
    >
      <UserRound className="size-4 sm:max-md:hidden lg:hidden" aria-hidden />
      <span className={label}>{signInLabel}</span>
    </Button>
  );
}
