import type { Session } from '@supabase/supabase-js';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { supabase } from '@/lib/supabase';
import { toE164 } from '@/lib/phone';
import type { BrokerContext } from '@/types';

interface SignInResult {
  ok: boolean;
  error?: string;
}

interface AuthContextValue {
  initializing: boolean;
  session: Session | null;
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
  const [initializing, setInitializing] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [broker, setBroker] = useState<BrokerContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  const mustChangePassword = Boolean(
    session?.user?.user_metadata?.must_change_password ??
      session?.user?.app_metadata?.must_change_password,
  );

  const fetchContext = useCallback(async (activeSession: Session | null) => {
    if (!activeSession) {
      setBroker(null);
      return;
    }
    setLoadingContext(true);
    try {
      const { data, error } = await supabase.rpc('get_broker_context');
      if (error) throw error;
      setBroker((data as BrokerContext) ?? null);
    } catch {
      setBroker(null);
    } finally {
      setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      setSession(data.session);
      await fetchContext(data.session);
      if (active) setInitializing(false);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      void fetchContext(s);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [fetchContext]);

  const signIn = useCallback(async (identifier: string, password: string): Promise<SignInResult> => {
    // Brokers sign in with an Ethiopian phone (OTP-provisioned auth); SubCity
    // Admins are provisioned by the portal with an email + password. Route on the
    // presence of an '@'.
    const trimmed = identifier.trim();
    const isEmail = trimmed.includes('@');
    const { error } = await supabase.auth.signInWithPassword(
      isEmail ? { email: trimmed.toLowerCase(), password } : { phone: toE164(trimmed), password },
    );
    if (error) {
      const msg = /invalid login credentials/i.test(error.message)
        ? `Incorrect ${isEmail ? 'email' : 'phone'} or password.`
        : error.message;
      return { ok: false, error: msg };
    }
    return { ok: true };
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setBroker(null);
  }, []);

  const clearMustChangePassword = useCallback(async () => {
    await supabase.auth.updateUser({ data: { must_change_password: false } });
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
  }, []);

  const updateProfile = useCallback(async (fields: { full_name?: string; avatar_url?: string }) => {
    if (fields.full_name !== undefined || fields.avatar_url !== undefined) {
      const { error } = await supabase.rpc('update_partner_profile', {
        p_full_name: fields.full_name ?? null,
        p_avatar_url: fields.avatar_url ?? null,
      });
      if (error) return { error: error.message };
    }
    await fetchContext(session);
    return { ok: true };
  }, [session, fetchContext]);

  const value = useMemo<AuthContextValue>(
    () => ({
      initializing,
      session,
      broker,
      loadingContext,
      mustChangePassword,
      signIn,
      signOut,
      refreshContext: () => fetchContext(session),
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
