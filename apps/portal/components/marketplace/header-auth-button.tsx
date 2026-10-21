'use client';

import { UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Header auth entry, driven by the server-validated auth store. Two states:
 *   • signed-in (with tenant profile) → link to /account
 *   • guest → "Sign in" button that opens the auth modal in-place
 *
 * A missing profile for a signed-in session is a server-side data error (the
 * OAuth callback and OTP flows both create the profile) — the account page
 * surfaces it; we don't gate the header on it. Below `sm` the label collapses
 * to an icon (kept as the accessible name) so the bar fits at 320px.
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
    return <div className="h-9 w-10 animate-pulse rounded-full bg-muted sm:w-24" aria-hidden />;
  }

  const base =
    'inline-flex h-9 items-center gap-1.5 rounded-full text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

  if (userId) {
    return (
      <Link
        href="/account"
        aria-label={accountLabel}
        className={`${base} w-9 justify-center border border-border hover:bg-muted sm:w-auto sm:px-4`}
      >
        <UserRound className="size-4" aria-hidden />
        <span className="hidden sm:inline">{accountLabel}</span>
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={() => openModal({ reason: t('signInReasonDefault') })}
      aria-label={signInLabel}
      className={`${base} w-9 justify-center bg-primary text-primary-foreground hover:bg-brand-dark sm:w-auto sm:px-4`}
    >
      <UserRound className="size-4 sm:hidden" aria-hidden />
      <span className="hidden sm:inline">{signInLabel}</span>
    </button>
  );
}
