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
 * surfaces it; we don't gate the header on it.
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
    return <div className="h-9 w-24 animate-pulse rounded-full bg-muted" aria-hidden />;
  }

  if (userId) {
    return (
      <Link
        href="/account"
        className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
      >
        <UserRound className="size-4" /> {accountLabel}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={() => openModal({ reason: t('signInReasonDefault') })}
      className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
    >
      {signInLabel}
    </button>
  );
}
