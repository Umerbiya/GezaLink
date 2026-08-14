import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useAuth } from '@/providers/auth-provider';

/**
 * The owner self-listing screens (`/owner/*`) are tenant-only. A broker session
 * unifies partner-app and marketplace-app under one identity, but brokers create
 * and manage listings exclusively in partner-app — the marketplace owner flow is
 * closed to them. This redirects a broker who reaches any `/owner/*` route (e.g.
 * via a deep link, since those paths are deep-link-whitelisted) back to the tabs.
 *
 * This is the UI half of the boundary; the server-side RPCs (`owner_create_listing`
 * et al.) independently reject broker sessions, so hiding/redirecting is defense in
 * depth, not the sole gate.
 *
 * Returns `true` while the redirect is pending (broker session) so callers can skip
 * rendering owner content in the interim.
 */
export function useBrokerOwnerGuard(): boolean {
  const router = useRouter();
  const { isBroker, roleResolved } = useAuth();

  useEffect(() => {
    if (roleResolved && isBroker) {
      router.replace('/');
    }
  }, [roleResolved, isBroker, router]);

  return isBroker;
}
