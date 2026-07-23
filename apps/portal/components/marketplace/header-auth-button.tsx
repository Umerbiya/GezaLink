'use client';

import { UserRound } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Header auth entry. Signed-in users get a link to their account; guests get a
 * button that opens the auth modal in-place (no navigation), consistent with
 * the gated-conversion flow.
 */
export function HeaderAuthButton({
  signInLabel,
  accountLabel,
}: {
  signInLabel: string;
  accountLabel: string;
}) {
  const userId = useAuthStore((s) => s.userId);
  const openModal = useAuthModalStore((s) => s.openModal);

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
      onClick={() => openModal({ reason: 'Sign in to GezaLink' })}
      className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
    >
      {signInLabel}
    </button>
  );
}
