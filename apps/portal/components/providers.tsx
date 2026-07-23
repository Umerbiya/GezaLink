'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { GuestStoreHydrator } from '@/components/guest-store-hydrator';
import { AuthSyncListener } from '@/components/auth-sync-listener';

/**
 * Client provider stack. TanStack Query is the source of truth for server state
 * once a user is authenticated (guest state lives in the Zustand stores added
 * in P1). One QueryClient per browser session via lazy `useState` init so it's
 * never shared across requests on the server.
 *
 * P2 mounts the auth-sync listener + gated-action modal host here.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <GuestStoreHydrator />
      <AuthSyncListener />
      {children}
    </QueryClientProvider>
  );
}
