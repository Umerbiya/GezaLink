import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { authClient } from '@/lib/auth-client';
import { migrateLegacySupabaseSession } from '@/lib/session-migration';
import type { AuthUser } from '@/lib/user';
import * as authService from '@/services/auth-service';
import type { AuthServiceResult, SignUpResult } from '@/services/auth-service';

export { CANCELLED } from '@/services/auth-service';

type AuthResult = AuthServiceResult;

/** Loose shape of Better Auth's session object — this app only ever reads
 * `user` off it (see `AuthContextValue.session`'s doc comment). */
export interface AuthSession {
  user: AuthUser;
}

interface AuthContextValue {
  session: AuthSession | null;
  user: AuthUser | null;
  /** True until the persisted session has been restored on launch. */
  initializing: boolean;
  /** Alias of `initializing`, per the required provider interface. */
  isLoading: boolean;
  isAuthenticated: boolean;
  /**
   * The signed-in user's platform role from `profiles` (e.g. `tenant`,
   * `local_broker`), or `null` when signed out / not yet resolved. Read via the
   * `get_broker_status` RPC — never from the session user object.
   */
  role: string | null;
  /**
   * True once the role has been resolved for the current session (or there is no
   * session). Gate broker-only redirects on this to avoid acting before the role
   * fetch completes.
   */
  roleResolved: boolean;
  /**
   * True when the session belongs to a `local_broker`. Brokers use marketplace-app
   * as a tenant-view session; the owner self-listing flow (Add Listing / My
   * Listings) is hidden from them and rejected server-side. Listing creation and
   * management live exclusively in partner-app.
   */
  isBroker: boolean;
  /**
   * True while the user is mid password-reset: the OTP was verified via the
   * recovery path and the app root should route to `/reset-password` instead of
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
  /** "Continue with Google" — built-in social sign-in via `@better-auth/expo`. */
  signInWithGoogle: () => Promise<AuthResult>;
  /** Flag/unflag the recovery routing state (see `recoveryPending`). */
  setRecoveryPending: (pending: boolean) => void;
  /** Sets a new password (requires an active recovery/normal session). */
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  /** Persists editable profile fields (full name / email) to the session user. */
  updateProfile: (fields: { fullName?: string; email?: string }) => Promise<AuthResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Better Auth–backed auth (Phase 8). Session persists via `@/lib/auth-client`
 * (`@better-auth/expo`'s SecureStore-backed cookie jar + a separately tracked
 * bearer token — see that file). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { data, isPending, refetch } = authClient.useSession();
  const [migrating, setMigrating] = useState(true);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [role, setRole] = useState<string | null>(null);
  const [roleResolved, setRoleResolved] = useState(false);

  // Best-effort exchange of a still-live legacy Supabase session (migration plan
  // §8.2) BEFORE this session is trusted — runs once, then forces a refetch so a
  // migrated user's session is picked up on this same launch rather than only
  // after the next foreground.
  useEffect(() => {
    let active = true;
    migrateLegacySupabaseSession()
      .then(() => {
        if (active) return refetch();
      })
      .finally(() => {
        if (active) setMigrating(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const session = useMemo<AuthSession | null>(
    () => (data?.session ? { user: data.user as AuthUser } : null),
    [data],
  );
  const initializing = isPending || migrating;

  // Resolve the session's platform role (tenant vs. local_broker) from `profiles`.
  // Re-runs whenever the signed-in user changes; clears immediately on sign-out so
  // a stale broker flag can never linger into the next session.
  const userId = session?.user?.id ?? null;
  useEffect(() => {
    if (!userId) {
      // Synchronous reset on sign-out, not a fetch result — mirrors the
      // pre-Phase-8 implementation's identical early-return. A stale broker
      // flag lingering into the next render (the alternative here) is worse
      // than the one extra render this causes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRole(null);
      setRoleResolved(true);
      return;
    }
    let active = true;
    setRoleResolved(false);
    authService
      .fetchMyRole()
      .then((r) => {
        if (!active) return;
        setRole(r);
        setRoleResolved(true);
      })
      .catch(() => {
        if (!active) return;
        setRole(null);
        setRoleResolved(true);
      });
    return () => {
      active = false;
    };
  }, [userId]);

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
      role,
      roleResolved,
      isBroker: role === 'local_broker',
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
    [session, initializing, recoveryPending, role, roleResolved, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
