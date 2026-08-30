'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';
import { useAuthModalStore } from '@/stores/auth-modal';

/**
 * Consumes the middleware's `?signin=1&redirect=<path>` hand-off (set when a
 * guest is bounced off a gated tenant route). Opens the auth modal in sign-in
 * mode and, on success, lands the user on their originally requested path —
 * closing the redirect dead-end. Reads `window.location` in an effect (not
 * `useSearchParams`) so it never forces the layout into dynamic rendering.
 * Renders nothing; mounted once in the public layout.
 */
export function AuthIntentOpener() {
  const t = useTranslations('auth');
  const router = useRouter();
  const openModal = useAuthModalStore((s) => s.openModal);
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;

    const params = new URLSearchParams(window.location.search);
    const wantsSignin = params.get('signin') === '1';
    if (!wantsSignin) return;
    handled.current = true;

    // Only accept a same-origin, locale-less path (starts with a single "/").
    const raw = params.get('redirect');
    const dest = raw && /^\/(?!\/)/.test(raw) ? raw : null;

    // Strip the hand-off params so a refresh/back doesn't re-trigger the modal.
    params.delete('signin');
    params.delete('redirect');
    const clean = window.location.pathname + (params.toString() ? `?${params}` : '');
    window.history.replaceState(null, '', clean);

    const goToDest = () => {
      if (dest) router.replace(dest);
    };

    // Already signed in on the client (rare cookie/store skew) → just proceed.
    if (useAuthStore.getState().userId) {
      goToDest();
      return;
    }

    openModal({ reason: t('signInReasonContinue'), onSuccess: goToDest });
  }, [openModal, router, t]);

  return null;
}
