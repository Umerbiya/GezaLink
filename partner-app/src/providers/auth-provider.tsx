import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { apiClient } from '@/lib/api';
import { authClient, clearBearerToken, type AuthSession } from '@/lib/auth-client';
import { toE164 } from '@/lib/phone';
import { migrateLegacySupabaseSessionIfNeeded } from '@/lib/session-migration';
import type { BrokerContext } from '@/types';

interface SignInResult {
  ok: boolean;
  error?: string;
}

interface AuthContextValue {
  initializing: boolean;
  session: AuthSession | null;
  broker: BrokerContext | null;
  /** True until the broker context has been fetched for the current session. */
  loadingContext: boolean;
  /** Temp-password flag set by the admin at account creation (user metadata). */
  mustChangePassword: boolean;
  signIn: (identifier: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  refreshContext: () => Promise<void>;
  clearMustChangePassword: () => Promise<void>;
  updateProfile: (fields: { full_name?: string; avatar_url?: string }) => Promise<{ error?: string; ok?: boolean }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [migrationChecked, setMigrationChecked] = useState(false);
  const { data: session, isPending, refetch: refetchSession } = authClient.useSession();
  const [broker, setBroker] = useState<BrokerContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  /**
   * KNOWN GAP (flag for review — see the Phase 8 report):
   *
   * This used to read `session.user.user_metadata.must_change_password`, a
   * value Supabase Auth let an admin stamp onto a newly-created broker/SubCity
   * Admin account at creation time (the "temp password, please change it"
   * flow). Better Auth has no equivalent today: `packages/auth/src/index.ts`'s
   * `user.additionalFields` declares only `lastSignInAt`, and a repo-wide
   * search turns up zero references to `must_change_password` outside this
   * app. There is no field to read it from and no `updateUser` call that
   * could persist clearing it (Better Auth silently drops unknown
   * `additionalFields`).
   *
   * Rather than invent a fake signal (e.g. misreading an unrelated field),
   * this is hard-coded `false` — the forced "Set Your Password" screen this
   * used to drive is effectively disabled until a server-side fix lands
   * (declare the field, and have wherever the portal creates a temp-password
   * account set it). `change-password.tsx` is still reachable manually from
   * Account settings and works standalone.
   */
  const mustChangePassword = false;

  // Best-effort, one-time: an install upgrading from the pre-Phase-8 build may
  // still hold a live Supabase session — exchange it for a Better Auth one
  // before treating "no session" as a real sign-out. Never blocks startup;
  // `initializing` stays true for at most this one check.
  useEffect(() => {
    let active = true;
    void migrateLegacySupabaseSessionIfNeeded()
      .then(() => {
        if (active) return refetchSession();
      })
      .finally(() => {
        if (active) setMigrationChecked(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchContext = useCallback(async (hasSession: boolean) => {
    if (!hasSession) {
      setBroker(null);
      return;
    }
    setLoadingContext(true);
    try {
      const { data, error } = await apiClient.call<BrokerContext>('get_broker_context');
      setBroker(error ? null : (data ?? null));
    } catch {
      setBroker(null);
    } finally {
      setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    if (isPending) return;
    void (async () => {
      await fetchContext(!!session);
    })();
  }, [session, isPending, fetchContext]);

  const signIn = useCallback(async (identifier: string, password: string): Promise<SignInResult> => {
    // Brokers sign in with an Ethiopian phone (OTP-provisioned auth); SubCity
    // Admins are provisioned by the portal with an email + password. Route on the
    // presence of an '@'.
    const trimmed = identifier.trim();
    const isEmail = trimmed.includes('@');
    const { error } = isEmail
      ? await authClient.signIn.email({ email: trimmed.toLowerCase(), password })
      : await authClient.signIn.phoneNumber({ phoneNumber: toE164(trimmed), password });
    if (error) {
      return {
        ok: false,
        error: error.message || `Incorrect ${isEmail ? 'email' : 'phone'} or password.`,
      };
    }
    return { ok: true };
  }, []);

  const signOut = useCallback(async () => {
    await authClient.signOut();
    await clearBearerToken();
    setBroker(null);
  }, []);

  const clearMustChangePassword = useCallback(async () => {
    // No-op — see the `mustChangePassword` note above. Kept so call sites
    // (and the forced-password screen, if it's re-enabled later) need no
    // further change once the server-side field exists.
  }, []);

  const updateProfile = useCallback(
    async (fields: { full_name?: string; avatar_url?: string }) => {
      if (fields.full_name !== undefined || fields.avatar_url !== undefined) {
        const { error } = await apiClient.call('update_partner_profile', {
          p_full_name: fields.full_name ?? null,
          p_avatar_url: fields.avatar_url ?? null,
        });
        if (error) return { error: error.message };
      }
      await fetchContext(!!session);
      return { ok: true };
    },
    [session, fetchContext],
  );

  const initializing = isPending || !migrationChecked;

  const value = useMemo<AuthContextValue>(
    () => ({
      initializing,
      session: session ?? null,
      broker,
      loadingContext,
      mustChangePassword,
      signIn,
      signOut,
      refreshContext: () => fetchContext(!!session),
      clearMustChangePassword,
      updateProfile,
    }),
    [
      initializing,
      session,
      broker,
      loadingContext,
      mustChangePassword,
      signIn,
      signOut,
      fetchContext,
      clearMustChangePassword,
      updateProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
