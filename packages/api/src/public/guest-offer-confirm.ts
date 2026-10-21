'use server';

/**
 * The public page behind the SMS link (Oct-19 plan P3.3): "Confirm an offer of X ETB for listing Y".
 * The token is the credential; every bad token (unknown, used, expired, offer no longer a draft)
 * is the same `guest_token_invalid`, so the page cannot be used to probe. Rate-limited by IP.
 */
import { err, ok, type ServerActionResult } from '../errors';
import { DomainError, domainFailure } from '../domain/errors';
import {
  confirmGuestOffer as confirmGuestOfferDomain,
  getGuestOfferForToken,
  type GuestOfferSummary,
} from '../domain/guest-offers';
import { checkRateLimit, getOtpVerifyLimit } from './rate-limit';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

async function limited(): Promise<boolean> {
  try {
    await checkRateLimit(getOtpVerifyLimit());
    return false;
  } catch {
    return true;
  }
}
// permissions: n/a — token-bearer endpoint for a guest with no account: the single-use token is the authorization, rate limited, and verified in SQL
export async function getGuestOffer(token: string): Promise<ServerActionResult<GuestOfferSummary>> {
  if (!TOKEN.test(token ?? '')) return domainFailure(new DomainError('guest_token_invalid'), 'getGuestOffer');
  if (await limited()) return err('RATE_LIMITED', 'Too many attempts. Please try again later.');
  try {
    return ok(await getGuestOfferForToken(token));
  } catch (e) {
    return domainFailure(e, 'getGuestOffer');
  }
}
// permissions: n/a — token-bearer endpoint for a guest with no account: the single-use token is the authorization, rate limited, and verified in SQL
export async function confirmGuestOffer(token: string): Promise<ServerActionResult<{ offerId: string }>> {
  if (!TOKEN.test(token ?? '')) return domainFailure(new DomainError('guest_token_invalid'), 'confirmGuestOffer');
  if (await limited()) return err('RATE_LIMITED', 'Too many attempts. Please try again later.');
  try {
    return ok(await confirmGuestOfferDomain(token));
  } catch (e) {
    return domainFailure(e, 'confirmGuestOffer');
  }
}
