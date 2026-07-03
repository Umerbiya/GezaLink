import type { Session, User } from '@supabase/supabase-js';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

import { toE164Ethiopia } from '@/lib/phone';
import { supabase } from '@/lib/supabase';

export type OtpChannel = 'sms' | 'email';

interface AuthResult {
  error?: string;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  /** True until the persisted session has been restored on launch. */
  initializing: boolean;
  isAuthenticated: boolean;
  /** Sends an SMS OTP to an Ethiopian number (project.md §2.6.6). */
  sendPhoneOtp: (phone: string) => Promise<AuthResult>;
  /** Sends a one-time code to an email (diaspora path, project.md §2.6.6). */
  sendEmailOtp: (email: string) => Promise<AuthResult>;
  /** Verifies a code for either channel and establishes the session. */
  verifyOtp: (channel: OtpChannel, contact: string, token: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'Something went wrong. Please try again.';
}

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

    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      // Historical adoption sync: link prior guest leads to this profile (§2.6.5).
      if (event === 'SIGNED_IN') {
        void (async () => {
          try {
            await supabase.rpc('adopt_guest_activity');
          } catch {
            // non-fatal
          }
        })();
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const sendPhoneOtp = async (phone: string): Promise<AuthResult> => {
      const { error } = await supabase.auth.signInWithOtp({ phone: toE164Ethiopia(phone) });
      return error ? { error: toMessage(error) } : {};
    };

    const sendEmailOtp = async (email: string): Promise<AuthResult> => {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true },
      });
      return error ? { error: toMessage(error) } : {};
    };

    const verifyOtp = async (
      channel: OtpChannel,
      contact: string,
      token: string,
    ): Promise<AuthResult> => {
      const { error } =
        channel === 'sms'
          ? await supabase.auth.verifyOtp({ phone: toE164Ethiopia(contact), token, type: 'sms' })
          : await supabase.auth.verifyOtp({ email: contact.trim(), token, type: 'email' });
      return error ? { error: toMessage(error) } : {};
    };

    const signOut = async () => {
      await supabase.auth.signOut();
    };

    return {
      session,
      user: session?.user ?? null,
      initializing,
      isAuthenticated: !!session?.user,
      sendPhoneOtp,
      sendEmailOtp,
      verifyOtp,
      signOut,
    };
  }, [session, initializing]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
