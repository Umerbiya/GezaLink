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

export type SignUpInput =
  | { method: 'phone'; phone: string; password: string; fullName: string }
  | { method: 'email'; email: string; password: string; fullName: string };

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
  /** Create an account from a phone number or an email address, plus a password and name. Both confirm with a code. */
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  /** Sign in with an email address or an Ethiopian phone number, plus the password. */
  signIn: (identifier: string, password: string) => Promise<AuthResult>;
  /** (Re)send a sign-up or recovery code to a phone number (SMS) or an email address. */
  sendOtp: (contact: string) => Promise<AuthResult>;
  /** Verify that code and establish the session. */
  verifyOtp: (contact: string, code: string) => Promise<AuthResult>;
  /** Send the code that verifies the phone number of the account that is signed in (the lister's submit gate, S3.6). */
  sendMyPhoneOtp: (phone: string) => Promise<AuthResult>;
  /** Confirm that code; on success the number is verified for posting. */
  verifyMyPhoneOtp: (phone: string, code: string) => Promise<AuthResult>;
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
  const { data, isPending } = authClient.useSession();
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [role, setRole] = useState<string | null>(null);
  const [roleResolved, setRoleResolved] = useState(false);

  const session = useMemo<AuthSession | null>(
    () => (data?.session ? { user: data.user as AuthUser } : null),
    [data],
  );
  const initializing = isPending;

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
      signUp: (input) =>
        input.method === 'email'
          ? authService.signUpWithEmail(input)
          : authService.signUpWithPhone(input),
      signIn: authService.signInWithPassword,
      sendOtp: authService.sendOtp,
      verifyOtp: authService.verifyOtp,
      sendMyPhoneOtp: authService.sendMyPhoneOtp,
      verifyMyPhoneOtp: authService.verifyMyPhoneOtp,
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
