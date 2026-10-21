'use server';
/**
 * Server Actions for offers to phone-only customers (Oct-19 plan P3.3). Thin wrappers over
 * `domain/guest-offers.ts`, in the order every action here follows: resolve the actor, refuse a
 * blocked one, ask the matrix, call the domain function, revalidate, return `ServerActionResult`.
 */
import { revalidatePath } from 'next/cache';

import { type ServerActionResult } from '../errors';
import { assertActiveAssignment } from '../session-security';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  cancelGuestOfferDraft as cancelGuestOfferDraftDomain,
  listGuestOfferLinks,
  resendGuestOfferLink as resendGuestOfferLinkDomain,
  draftOfferForGuest as draftOfferForGuestDomain,
  sendGuestOfferOtp as sendGuestOfferOtpDomain,
  verifyGuestOfferOtp as verifyGuestOfferOtpDomain,
  type DraftGuestOfferResult,
  type GuestOfferLink,
  type GuestOfferTermsInput,
  type SendGuestOtpResult,
  type VerifyGuestOtpResult,
} from '../domain/guest-offers';

/** Refuses a blocked or revoked actor before the matrix is asked (writes are new work). */
const names = {
  sendGuestOfferOtp: 'sendGuestOfferOtp',
  verifyGuestOfferOtp: 'verifyGuestOfferOtp',
  draftOfferForGuest: 'draftOfferForGuest',
  resendGuestOfferLink: 'resendGuestOfferLink',
  cancelGuestOfferDraft: 'cancelGuestOfferDraft',
  getGuestOfferLinks: 'getGuestOfferLinks',
} as const;

/** Texts the guest customer a one-time code to read back on the call. */
export async function sendGuestOfferOtp(requirementId: string): Promise<ServerActionResult<SendGuestOtpResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.guest_verify')) return domainFailure(new Error('forbidden'), names.sendGuestOfferOtp);
  try {
    return { data: await sendGuestOfferOtpDomain(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, names.sendGuestOfferOtp);
  }
}

/** Checks the code the customer read back. A wrong code is `{ verified: false, reason }`. */
export async function verifyGuestOfferOtp(requirementId: string, code: string): Promise<ServerActionResult<VerifyGuestOtpResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.guest_verify')) return domainFailure(new Error('forbidden'), names.verifyGuestOfferOtp);
  try {
    return { data: await verifyGuestOfferOtpDomain(requirementId, code, actor), error: null };
  } catch (e) {
    return domainFailure(e, names.verifyGuestOfferOtp);
  }
}

/** Drafts the offer for a verified guest and texts them the confirmation link. */
export async function draftOfferForGuest(input: GuestOfferTermsInput): Promise<ServerActionResult<DraftGuestOfferResult>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.guest_draft')) return domainFailure(new Error('forbidden'), names.draftOfferForGuest);
  try {
    const data = await draftOfferForGuestDomain(input, actor);
    revalidatePath('/admin/offers');
    revalidatePath('/admin/advisor');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, names.draftOfferForGuest);
  }
}

/** Sends a fresh link for a guest's draft (the old one stops working). */
export async function resendGuestOfferLink(offerId: string): Promise<ServerActionResult<{ sentTo: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.guest_draft')) return domainFailure(new Error('forbidden'), names.resendGuestOfferLink);
  try {
    const data = await resendGuestOfferLinkDomain(offerId, actor);
    revalidatePath('/admin/requirements');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, names.resendGuestOfferLink);
  }
}

/** Withdraws an unconfirmed guest draft; its link stops working. */
export async function cancelGuestOfferDraft(offerId: string): Promise<ServerActionResult<{ offerId: string }>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  const active = await assertActiveAssignment();
  if (active.error) return { data: null, error: active.error };
  if (!couldAct(actor, 'offer.guest_cancel')) return domainFailure(new Error('forbidden'), names.cancelGuestOfferDraft);
  try {
    const data = await cancelGuestOfferDraftDomain(offerId, actor);
    revalidatePath('/admin/offers');
    revalidatePath('/admin/requirements');
    revalidatePath('/admin/advisor');
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, names.cancelGuestOfferDraft);
  }
}

/** Where each guest draft's confirmation link stands, for the Offers tab. A read: no assignment gate. */
export async function getGuestOfferLinks(requirementId: string): Promise<ServerActionResult<GuestOfferLink[]>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'offer.guest_draft')) return domainFailure(new Error('forbidden'), names.getGuestOfferLinks);
  try {
    return { data: await listGuestOfferLinks(requirementId, actor), error: null };
  } catch (e) {
    return domainFailure(e, names.getGuestOfferLinks);
  }
}
