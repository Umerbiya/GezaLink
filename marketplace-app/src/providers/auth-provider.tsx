import type { Session, User } from '@supabase/supabase-js';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { supabase } from '@/lib/supabase';
import * as authService from '@/services/auth-service';
import type { AuthServiceResult, SignUpResult } from '@/services/auth-service';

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
  /**
   * True while the user is mid password-reset: the session was minted by a
   * recovery OTP and the app root should route to `/reset-password` instead of
   * the tabs. Cleared once the new password is set.
   */
  recoveryPending: boolean;
  /** Create an account from phone + password (+ name, optional email). */
  signUp: (input: {
    phone: string;
    password: string;
    fullName: string;
    email?: string;
  }) => Promise<SignUpResult>;
  /** Sign in with an Ethiopian phone number + password. */
  signIn: (phone: string, password: string) => Promise<AuthResult>;
  /** (Re)send a signup-confirmation or recovery SMS OTP. */
  sendPhoneOtp: (phone: string, createUser?: boolean) => Promise<AuthResult>;
  /** Verify an SMS OTP and establish the session. */
  verifyPhoneOtp: (phone: string, token: string) => Promise<AuthResult>;
  /** "Continue with Google" — Expo-Go-safe web OAuth (no native module). */
  signInWithGoogle: () => Promise<AuthResult>;
  /** Flag/unflag the recovery routing state (see `recoveryPending`). */
  setRecoveryPending: (pending: boolean) => void;
  /** Sets a new password (requires an active recovery/normal session). */
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  /** Persists editable profile fields (full name / email) to user metadata. */
  updateProfile: (fields: { fullName?: string; email?: string }) => Promise<AuthResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Supabase-backed auth. Sessions persist via AsyncStorage (see `@/lib/supabase`). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [recoveryPending, setRecoveryPending] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setSession(data.session);
        setInitializing(false);
      })
      .catch(() => {
        // No network / transient failure on launch — fall back to guest rather
        // than hanging the splash screen (SessionGate) forever.
        if (!active) return;
        setSession(null);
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

  const signOut = useCallback(async () => {
    setRecoveryPending(false);
    await authService.signOut();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      initializing,
      isLoading: initializing,
      isAuthenticated: !!session?.user,
      recoveryPending,
      signUp: authService.signUpWithPhone,
      signIn: authService.signInWithPhonePassword,
      sendPhoneOtp: authService.sendPhoneOtp,
      verifyPhoneOtp: authService.verifyPhoneOtp,
      signInWithGoogle: authService.signInWithGoogle,
      setRecoveryPending,
      updatePassword: authService.updatePassword,
      updateProfile: authService.updateProfile,
      signOut,
    }),
    [session, initializing, recoveryPending, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
