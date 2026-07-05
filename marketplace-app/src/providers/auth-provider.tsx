import type { Session, User } from '@supabase/supabase-js';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

import { supabase } from '@/lib/supabase';
import * as authService from '@/services/auth-service';
import type { AuthServiceResult, OtpChannel } from '@/services/auth-service';

export type { OtpChannel } from '@/services/auth-service';
export { CANCELLED } from '@/services/auth-service';

type AuthResult = AuthServiceResult;

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  /** True until the persisted session has been restored on launch. */
  initializing: boolean;
  /** Alias of `initializing`, per the required provider interface. */
  isLoading: boolean;
  isAuthenticated: boolean;
  /** Sends an SMS OTP to an Ethiopian number; `fullName` seeds new-account metadata. */
  sendPhoneOtp: (phone: string, fullName?: string) => Promise<AuthResult>;
  /** Sends a one-time code to an email (diaspora path); `fullName` seeds metadata. */
  sendEmailOtp: (email: string, fullName?: string) => Promise<AuthResult>;
  /** Verifies a code for either channel and establishes the session. */
  verifyOtp: (channel: OtpChannel, contact: string, token: string) => Promise<AuthResult>;
  /** "Continue with Google" — Expo-Go-safe web OAuth (no native module). */
  signInWithGoogle: () => Promise<AuthResult>;
  /** Emails a password-reset link. */
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  /** Sets a new password (requires an active recovery/normal session). */
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  /** Persists editable profile fields (full name) to the auth user's metadata. */
  updateProfile: (fields: { fullName?: string }) => Promise<AuthResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Supabase-backed auth. Sessions persist via AsyncStorage (see `@/lib/supabase`). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setInitializing(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const verifyOtp = (channel: OtpChannel, contact: string, token: string): Promise<AuthResult> =>
      channel === 'sms'
        ? authService.verifyOtp(contact, token)
        : authService.verifyEmailOtp(contact, token);

    return {
      session,
      user: session?.user ?? null,
      initializing,
      isLoading: initializing,
      isAuthenticated: !!session?.user,
      sendPhoneOtp: authService.signInWithPhone,
      sendEmailOtp: authService.signInWithEmail,
      verifyOtp,
      signInWithGoogle: authService.signInWithGoogle,
      requestPasswordReset: authService.requestPasswordReset,
      updatePassword: authService.updatePassword,
      updateProfile: authService.updateProfile,
      signOut: authService.signOut,
    };
  }, [session, initializing]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
