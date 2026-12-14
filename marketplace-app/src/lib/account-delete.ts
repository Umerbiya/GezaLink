import type { MessageKey } from '@/i18n/messages';

/**
 * The Delete account screen's rules (dec-13 R3.2, finding AUD-005), kept out of the component so a test can walk every state
 * (`account-delete.test.ts`; the jest config renders no components).
 *
 * The flow: explain what is lost -> prove it is you again -> one confirm -> `identity.deleteMyAccount` -> sign out on this phone.
 *
 * "Prove it is you" is a SIGN-IN, not a password check: the server accepts the call only from a session minted in the last five minutes
 * (`RECENT_SIGN_IN_MS` in `packages/api/src/modules/identity/account-deletion.ts`; `reauth_required` otherwise), and a sign-in mints one.
 * That is why the three ways in are the three ways to sign in: a password and an SMS code for an account with a phone (the app signs up
 * by phone), and Google for one without.
 *
 * Two rules the plan states and this file keeps:
 *  - No network after the confirm: the error is shown and nothing is signed out (`deleteFailed` with `network_error` returns to `confirm`).
 *  - A 401 after the deletion (the login is gone: the call was already made on this or another device) is the expected way to the
 *    sign-in screen, so it ends as a success, not as an error.
 */

export type ReauthMethod = 'password' | 'otp' | 'google';
export type DeleteStep = 'explain' | 'reauth' | 'confirm' | 'deleting' | 'done';

/** The server's window (`RECENT_SIGN_IN_MS`). */
export const REAUTH_WINDOW_MS = 5 * 60 * 1000;
/** Margin kept off that window, so a confirm that is a few seconds from expiring asks again instead of failing at the server. */
export const REAUTH_MARGIN_MS = 30 * 1000;

/** The ways to confirm, for an account that has a phone number or does not. */
export function reauthMethodsFor(hasPhone: boolean): ReauthMethod[] {
  return hasPhone ? ['password', 'otp'] : ['google'];
}

/** Is a re-authentication made at `at` (epoch ms) still good for a call at `now`? A missing or future time is not (fail closed). */
export function isReauthFresh(at: number | null, now: number): boolean {
  if (at === null) return false;
  const age = now - at;
  return Number.isFinite(age) && age >= -5_000 && age <= REAUTH_WINDOW_MS - REAUTH_MARGIN_MS;
}

/** Every code the screen can show a line for. The first three are the codes of the contract; the rest are the screen's own. */
export const DELETE_ERROR_CODES = [
  'reauth_required',
  'account_deleted',
  'forbidden',
  'rate_limited',
  'account_suspended',
  'network_error',
  'reauth_failed',
  'generic',
] as const;
export type DeleteErrorCode = (typeof DELETE_ERROR_CODES)[number];

/** The catalog key of a code's line (`accountDelete.error.<code>`). */
export function errorKey(code: DeleteErrorCode): MessageKey {
  return `accountDelete.error.${code}` as MessageKey;
}

function messageOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

function statusOf(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number') return (err as { status: number }).status;
  return null;
}

const NETWORK = /network request failed|failed to fetch|network_error|timed? ?out|aborted/i;

/**
 * What a failed `identity.deleteMyAccount` call means for the screen. `unauthenticated` is kept apart from the codes of the contract
 * because it is the "the login is already gone" answer (see the file header); the reducer treats it like `account_deleted`.
 */
export function normalizeDeleteError(err: unknown): DeleteErrorCode | 'unauthenticated' {
  const message = messageOf(err);
  if (message === 'network_error' || NETWORK.test(message)) return 'network_error';
  if (message === 'unauthenticated' || statusOf(err) === 401) return 'unauthenticated';
  if (message === 'reauth_required' || message === 'account_deleted' || message === 'forbidden' || message === 'rate_limited' || message === 'account_suspended') {
    return message;
  }
  if (statusOf(err) === 429) return 'rate_limited';
  return 'generic';
}

/**
 * What a failed sign-in (password, SMS code or Google) means for the screen. A wrong password and a wrong or expired code are the same
 * line on purpose (nothing says which half was wrong); a rate limit, a dead network and a server fault are named.
 */
export function normalizeReauthError(err: unknown): DeleteErrorCode {
  const message = messageOf(err);
  const status = statusOf(err);
  if (status === 429 || message === 'rate_limited' || /too many|rate.?limit/i.test(message)) return 'rate_limited';
  if (NETWORK.test(message)) return 'network_error';
  if (status !== null && status >= 500) return 'generic';
  return 'reauth_failed';
}

export interface DeleteState {
  step: DeleteStep;
  /** The way chosen on the re-authentication step; `null` until one is (see {@link activeMethod}). */
  method: ReauthMethod | null;
  /** An SMS code was sent for this attempt (the `otp` method). */
  codeSent: boolean;
  /** When the person last proved it (epoch ms); `null` until they have, and again once the server says it is stale. */
  reauthAt: number | null;
  error: DeleteErrorCode | null;
}

export const INITIAL_DELETE_STATE: DeleteState = { step: 'explain', method: null, codeSent: false, reauthAt: null, error: null };

export type DeleteEvent =
  | { type: 'continue' }
  | { type: 'back' }
  | { type: 'chooseMethod'; method: ReauthMethod }
  | { type: 'codeSent' }
  | { type: 'reauthOk'; at: number }
  | { type: 'reauthFailed'; code: DeleteErrorCode }
  | { type: 'confirm'; now: number }
  | { type: 'deleteOk' }
  | { type: 'deleteFailed'; code: DeleteErrorCode | 'unauthenticated' };

/** The way to show: the one chosen, or the only one there is. */
export function activeMethod(state: Pick<DeleteState, 'method'>, methods: readonly ReauthMethod[]): ReauthMethod | null {
  if (state.method && methods.includes(state.method)) return state.method;
  return methods.length === 1 ? methods[0]! : null;
}

/** Can the person leave the flow by going back? Not while the call is out, and not once it succeeded. */
export function canGoBack(step: DeleteStep): boolean {
  return step !== 'deleting' && step !== 'done';
}

/** An event that does not belong to the step it arrives in leaves the state alone (a double tap, a late callback). */
export function deleteReducer(state: DeleteState, event: DeleteEvent): DeleteState {
  switch (event.type) {
    case 'continue':
      return state.step === 'explain' ? { ...state, step: 'reauth', error: null } : state;

    case 'back':
      if (state.step === 'reauth') return { ...INITIAL_DELETE_STATE };
      if (state.step === 'confirm') return { ...INITIAL_DELETE_STATE };
      return state;

    case 'chooseMethod':
      return state.step === 'reauth' ? { ...state, method: event.method, codeSent: false, error: null } : state;

    case 'codeSent':
      return state.step === 'reauth' && state.method === 'otp' ? { ...state, codeSent: true, error: null } : state;

    case 'reauthFailed':
      return state.step === 'reauth' ? { ...state, error: event.code } : state;

    case 'reauthOk':
      return state.step === 'reauth' ? { ...state, step: 'confirm', reauthAt: event.at, error: null } : state;

    case 'confirm':
      if (state.step !== 'confirm') return state;
      // Too old to be accepted: ask again here instead of sending a call the server will refuse.
      if (!isReauthFresh(state.reauthAt, event.now)) return { ...state, step: 'reauth', reauthAt: null, codeSent: false, error: 'reauth_required' };
      return { ...state, step: 'deleting', error: null };

    case 'deleteOk':
      return state.step === 'deleting' ? { ...state, step: 'done', error: null } : state;

    case 'deleteFailed': {
      if (state.step !== 'deleting') return state;
      // Already deleted (a second call, or the login is gone): the end the person wanted, so sign out as for a success.
      if (event.code === 'unauthenticated' || event.code === 'account_deleted') return { ...state, step: 'done', error: null };
      // The server's window closed first: ask again.
      if (event.code === 'reauth_required') return { ...state, step: 'reauth', reauthAt: null, codeSent: false, error: 'reauth_required' };
      // Anything else (no network above all): nothing was deleted and nothing is signed out; stay on the confirm with the reason.
      return { ...state, step: 'confirm', error: event.code };
    }
  }
}

/**
 * The AsyncStorage keys that hold this person's data on this phone. Device settings (language, theme, onboarding, the device id) and the
 * listings cache are not theirs and stay. The names are the owners' constants (`favorites-provider.tsx`, `inbox-provider.tsx`,
 * `components/inbox/quick-replies.tsx`), which are private to those files; `account-delete.test.ts` reads the sources to keep them equal.
 */
export function personalStorageKeys(userId: string): string[] {
  return ['@kiraylink_favorites', `gezalink.outbox.v1.${userId}`, 'gezalink.quickReplies.v1'];
}
