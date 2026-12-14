import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import {
  DELETE_ERROR_CODES,
  INITIAL_DELETE_STATE,
  REAUTH_MARGIN_MS,
  REAUTH_WINDOW_MS,
  activeMethod,
  canGoBack,
  deleteReducer,
  errorKey,
  isReauthFresh,
  normalizeDeleteError,
  normalizeReauthError,
  personalStorageKeys,
  reauthMethodsFor,
  type DeleteEvent,
  type DeleteState,
} from '@/lib/account-delete';

const T0 = 1_800_000_000_000;

/** Drive the reducer through a list of events. */
function run(events: DeleteEvent[], from: DeleteState = INITIAL_DELETE_STATE): DeleteState {
  return events.reduce(deleteReducer, from);
}

const toConfirm: DeleteEvent[] = [{ type: 'continue' }, { type: 'chooseMethod', method: 'password' }, { type: 'reauthOk', at: T0 }];
const toDeleting: DeleteEvent[] = [...toConfirm, { type: 'confirm', now: T0 + 10_000 }];

describe('the screen\'s states', () => {
  it('starts on the explanation, with nothing chosen and nothing proved', () => {
    expect(INITIAL_DELETE_STATE).toEqual({ step: 'explain', method: null, codeSent: false, reauthAt: null, error: null });
  });

  it('walks explain -> reauth -> confirm -> deleting -> done', () => {
    expect(run([{ type: 'continue' }]).step).toBe('reauth');
    expect(run(toConfirm)).toMatchObject({ step: 'confirm', reauthAt: T0, error: null });
    expect(run(toDeleting).step).toBe('deleting');
    expect(run([...toDeleting, { type: 'deleteOk' }]).step).toBe('done');
  });

  it('keeps a wrong password on the re-authentication step, with its line, and lets the next try pass', () => {
    const failed = run([{ type: 'continue' }, { type: 'chooseMethod', method: 'password' }, { type: 'reauthFailed', code: 'reauth_failed' }]);
    expect(failed).toMatchObject({ step: 'reauth', error: 'reauth_failed' });
    expect(deleteReducer(failed, { type: 'reauthOk', at: T0 })).toMatchObject({ step: 'confirm', error: null });
  });

  it('tracks the SMS code: sent only for the code method, and cleared when the way changes', () => {
    const base = run([{ type: 'continue' }]);
    expect(deleteReducer(base, { type: 'codeSent' }).codeSent).toBe(false); // no method chosen yet
    const otp = run([{ type: 'chooseMethod', method: 'otp' }, { type: 'codeSent' }], base);
    expect(otp).toMatchObject({ method: 'otp', codeSent: true });
    expect(deleteReducer(otp, { type: 'chooseMethod', method: 'password' })).toMatchObject({ method: 'password', codeSent: false });
    expect(deleteReducer(otp, { type: 'reauthFailed', code: 'rate_limited' })).toMatchObject({ codeSent: true, error: 'rate_limited' });
  });

  it('goes back to the start from the re-authentication and the confirm, and forgets what was proved', () => {
    expect(run([{ type: 'continue' }, { type: 'back' }])).toEqual(INITIAL_DELETE_STATE);
    expect(run([...toConfirm, { type: 'back' }])).toEqual(INITIAL_DELETE_STATE);
  });

  it('cannot go back while the call is out or after it succeeded', () => {
    expect(canGoBack('deleting')).toBe(false);
    expect(canGoBack('done')).toBe(false);
    expect(canGoBack('explain') && canGoBack('reauth') && canGoBack('confirm')).toBe(true);
    const deleting = run(toDeleting);
    expect(deleteReducer(deleting, { type: 'back' })).toBe(deleting);
  });

  it('ignores an event that does not belong to the step it arrives in', () => {
    const start = INITIAL_DELETE_STATE;
    for (const event of [
      { type: 'reauthOk', at: T0 },
      { type: 'confirm', now: T0 },
      { type: 'deleteOk' },
      { type: 'deleteFailed', code: 'generic' },
      { type: 'reauthFailed', code: 'generic' },
    ] as DeleteEvent[]) {
      expect(deleteReducer(start, event)).toBe(start);
    }
    // A double tap on Delete: the second `confirm` arrives while the call is out.
    const deleting = run(toDeleting);
    expect(deleteReducer(deleting, { type: 'confirm', now: T0 + 11_000 })).toBe(deleting);
    // A late success after the end changes nothing.
    const done = run([...toDeleting, { type: 'deleteOk' }]);
    expect(deleteReducer(done, { type: 'deleteFailed', code: 'network_error' })).toBe(done);
  });
});

describe('the five-minute window', () => {
  it('is fresh from the moment of the sign-in until the server\'s window less a margin', () => {
    expect(isReauthFresh(T0, T0)).toBe(true);
    expect(isReauthFresh(T0, T0 + REAUTH_WINDOW_MS - REAUTH_MARGIN_MS)).toBe(true);
    expect(isReauthFresh(T0, T0 + REAUTH_WINDOW_MS - REAUTH_MARGIN_MS + 1)).toBe(false);
    expect(isReauthFresh(T0, T0 + REAUTH_WINDOW_MS)).toBe(false);
  });

  it('fails closed on a missing, future or broken time', () => {
    expect(isReauthFresh(null, T0)).toBe(false);
    expect(isReauthFresh(T0 + 60_000, T0)).toBe(false);
    expect(isReauthFresh(Number.NaN, T0)).toBe(false);
  });

  it('asks again, without calling the server, when the confirm comes too late', () => {
    const late = run([...toConfirm, { type: 'confirm', now: T0 + REAUTH_WINDOW_MS }]);
    expect(late).toMatchObject({ step: 'reauth', reauthAt: null, error: 'reauth_required' });
  });

  it('asks again when the server says the window closed first', () => {
    const back = run([...toDeleting, { type: 'deleteFailed', code: 'reauth_required' }]);
    expect(back).toMatchObject({ step: 'reauth', reauthAt: null, codeSent: false, error: 'reauth_required' });
  });
});

describe('what happens when the call fails', () => {
  it('with no network: stays on the confirm with the reason, nothing is deleted or signed out', () => {
    const failed = run([...toDeleting, { type: 'deleteFailed', code: 'network_error' }]);
    expect(failed).toMatchObject({ step: 'confirm', error: 'network_error' });
    // ... and the person can try again from there.
    expect(deleteReducer({ ...failed, reauthAt: T0 }, { type: 'confirm', now: T0 + 20_000 }).step).toBe('deleting');
  });

  it.each(['generic', 'rate_limited', 'account_suspended', 'forbidden'] as const)('%s: stays on the confirm with its line', (code) => {
    expect(run([...toDeleting, { type: 'deleteFailed', code }])).toMatchObject({ step: 'confirm', error: code });
  });

  it('treats "already deleted" and a 401 (the login is gone) as the end the person wanted', () => {
    expect(run([...toDeleting, { type: 'deleteFailed', code: 'account_deleted' }])).toMatchObject({ step: 'done', error: null });
    expect(run([...toDeleting, { type: 'deleteFailed', code: 'unauthenticated' }])).toMatchObject({ step: 'done', error: null });
  });
});

describe('the ways to confirm', () => {
  it('offers password and code to an account with a phone, Google to one without', () => {
    expect(reauthMethodsFor(true)).toEqual(['password', 'otp']);
    expect(reauthMethodsFor(false)).toEqual(['google']);
  });

  it('shows the chosen way, the only way, or nothing until one is chosen', () => {
    expect(activeMethod({ method: null }, ['google'])).toBe('google');
    expect(activeMethod({ method: null }, ['password', 'otp'])).toBeNull();
    expect(activeMethod({ method: 'otp' }, ['password', 'otp'])).toBe('otp');
    // A way this account does not have is not shown.
    expect(activeMethod({ method: 'otp' }, ['google'])).toBe('google');
  });
});

describe('error codes', () => {
  it('names every code the contract can answer, and the app has a line in both languages for each', () => {
    const contract = CONTRACTS['identity.deleteMyAccount'].errors as readonly string[];
    expect(contract.length).toBeGreaterThan(0);
    for (const code of contract) {
      expect([code, normalizeDeleteError({ message: code })]).not.toEqual([code, 'generic']);
    }
    for (const code of DELETE_ERROR_CODES) {
      const key = errorKey(code) as MessageKey;
      expect([code, typeof messages.en[key]]).toEqual([code, 'string']);
      expect([code, String(messages.am[key]).length > 0]).toEqual([code, true]);
    }
    // The lines the plan asks for by name.
    for (const code of ['account_suspended', 'reauth_required', 'rate_limited'] as const) expect(DELETE_ERROR_CODES).toContain(code);
  });

  it('reads the REST client\'s answers', () => {
    expect(normalizeDeleteError({ message: 'reauth_required' })).toBe('reauth_required');
    expect(normalizeDeleteError({ message: 'rate_limited' })).toBe('rate_limited');
    expect(normalizeDeleteError({ message: 'account_suspended' })).toBe('account_suspended');
    expect(normalizeDeleteError({ message: 'network_error' })).toBe('network_error');
    expect(normalizeDeleteError(new TypeError('Network request failed'))).toBe('network_error');
    expect(normalizeDeleteError({ message: 'unauthenticated' })).toBe('unauthenticated');
    expect(normalizeDeleteError({ message: 'internal_error' })).toBe('generic');
    expect(normalizeDeleteError(undefined)).toBe('generic');
  });

  it('reads a failed sign-in: one line for a wrong password or code, and the limit and the network named', () => {
    expect(normalizeReauthError({ status: 401, message: 'Invalid phone number or password' })).toBe('reauth_failed');
    expect(normalizeReauthError({ status: 400, message: 'Invalid OTP' })).toBe('reauth_failed');
    expect(normalizeReauthError({ status: 429, message: 'Too many requests' })).toBe('rate_limited');
    expect(normalizeReauthError({ message: 'rate_limited' })).toBe('rate_limited');
    expect(normalizeReauthError(new TypeError('Network request failed'))).toBe('network_error');
    expect(normalizeReauthError({ status: 500, message: 'boom' })).toBe('generic');
  });

  it('follows the copy rules: sentence case, no exclamation mark, no emoji, no placeholder left in an error line', () => {
    for (const code of DELETE_ERROR_CODES) {
      for (const text of [messages.en[errorKey(code) as MessageKey], messages.am[errorKey(code) as MessageKey]] as string[]) {
        expect(text).not.toMatch(/[!！]/);
        expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(text).not.toMatch(/\{/);
      }
      const en = messages.en[errorKey(code) as MessageKey] as string;
      expect(en[0]).toBe(en[0]!.toUpperCase());
    }
  });
});

describe('what is cleared on this phone', () => {
  const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

  it('names the person\'s own keys and none of the device\'s settings', () => {
    const keys = personalStorageKeys('u-1');
    expect(keys).toContain('gezalink.outbox.v1.u-1');
    expect(keys.join(' ')).not.toMatch(/locale|theme|onboarding|device_id|listings_cache/i);
  });

  it('matches the constants the owners of those keys use', () => {
    const keys = personalStorageKeys('u-1');
    expect(src('providers/favorites-provider.tsx')).toContain(`FAVORITES_CACHE_KEY = '${keys[0]}'`);
    expect(src('providers/inbox-provider.tsx')).toContain('`gezalink.outbox.v1.${userId}`');
    expect(src('components/inbox/quick-replies.tsx')).toContain(`const KEY = '${keys[2]}'`);
  });
});
