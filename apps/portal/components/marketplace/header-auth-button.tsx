'use client';

import { UserRound } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Header auth entry, driven by the server-validated auth store. Three states:
 *   • signed-in tenant (`userId && hasProfile`) → link to /account
 *   • authenticated but no tenant profile → "Finish setup" (opens the complete
 *     modal — e.g. a Google login without a phone)
 *   • guest → "Sign in" button that opens the auth modal in-place (no navigation)
 */
export function HeaderAuthButton({
  signInLabel,
  accountLabel,
  finishSetupLabel,
}: {
  signInLabel: string;
  accountLabel: string;
  finishSetupLabel: string;
}) {
  const userId = useAuthStore((s) => s.userId);
  const hasProfile = useAuthStore((s) => s.hasProfile);
  const ready = useAuthStore((s) => s.ready);
  const openModal = useAuthModalStore((s) => s.openModal);

  // Until the session resolves, render a neutral placeholder to avoid a
  // sign-in ↔ account flash for already-signed-in users.
  if (!ready) {
    return <div className="h-9 w-24 animate-pulse rounded-full bg-muted" aria-hidden />;
  }

  if (userId && hasProfile) {
    return (
      <Link
        href="/account"
        className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
      >
        <UserRound className="size-4" /> {accountLabel}
      </Link>
    );
  }

  if (userId && !hasProfile) {
    return (
      <button
        type="button"
        onClick={() => openModal({ reason: 'Finish setting up your account', mode: 'complete' })}
        className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
      >
        {finishSetupLabel}
      </button>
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
