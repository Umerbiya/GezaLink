'use server';
/**
 * Server Actions for the Agreement and close screens' *reads* (implementation plan
 * Stage 3, Phase 3.5, decision D10). The capture writes stay in `agreements.ts`
 * and the close in `transactions.ts#closeListingDeal`; both authorize in SQL.
 *
 * Same shape as `actions/showings.ts`: resolve the actor, ask the matrix whether
 * the role could ever do this, call the domain function (which judges the real
 * offer), return `ServerActionResult<T>`.
 *
 * The photographed form lives in the private bucket, so the photo key a domain
 * read returns is turned into an expiring presigned URL here — the domain layer
 * does not import the storage client. `presignStorageGet` returns `null` when the
 * docs bucket is unconfigured or the key is public, and the screens treat `null`
 * as "no preview" rather than failing.
 */

import { type ServerActionResult } from '../errors';
import { couldAct, resolveActor } from '../domain';
import { domainFailure } from '../domain/errors';
import {
  getAgreementWorkspace as getAgreementWorkspaceDomain,
  getCloseCandidates as getCloseCandidatesDomain,
  getMyAgreementForms as getMyAgreementFormsDomain,
  type AgreementRecord,
  type AgreementWorkspace,
  type CloseCandidate,
  type CloseCandidates,
  type MyAgreementForms,
} from '../domain/agreement-capture';
import { presignStorageGet } from '../storage';

/** The photo is shown for a few minutes while someone reads the form, never stored. */
const PHOTO_URL_TTL_SECONDS = 600;

type WithPhotoUrl<T> = T & { photoUrl: string | null };

async function withPhotoUrl<T extends { photoKey: string | null }>(row: T): Promise<WithPhotoUrl<T>> {
  return { ...row, photoUrl: row.photoKey ? await presignStorageGet(row.photoKey, PHOTO_URL_TTL_SECONDS) : null };
}

export type AgreementWorkspaceView = Omit<AgreementWorkspace, 'agreement'> & {
  agreement: WithPhotoUrl<AgreementRecord> | null;
};

export type CloseCandidateView = Omit<CloseCandidate, 'agreement'> & {
  agreement: (NonNullable<CloseCandidate['agreement']> & { photoUrl: string | null }) | null;
};

export type CloseCandidatesView = Omit<CloseCandidates, 'candidates'> & { candidates: CloseCandidateView[] };

/**
 * One offer's agreement, as the viewer may act on it. Pass the offer id (from an
 * accepted offer or a completed showing) or an agreement id.
 */
export async function getAgreementWorkspace(
  ref: { offerId: string } | { agreementId: string },
): Promise<ServerActionResult<AgreementWorkspaceView>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'offer.read') && !couldAct(actor, 'agreement.create')) {
    return domainFailure(new Error('forbidden'), 'getAgreementWorkspace');
  }
  try {
    const ws = await getAgreementWorkspaceDomain(ref, actor);
    return {
      data: { ...ws, agreement: ws.agreement ? await withPhotoUrl(ws.agreement) : null },
      error: null,
    };
  } catch (e) {
    return domainFailure(e, 'getAgreementWorkspace');
  }
}

/** The viewer's own Agreement Codes — allocated, on a photographed form, consumed. */
export async function getMyAgreementForms(): Promise<ServerActionResult<MyAgreementForms>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'agreement_code.hold')) return domainFailure(new Error('forbidden'), 'getMyAgreementForms');
  try {
    return { data: await getMyAgreementFormsDomain(actor), error: null };
  } catch (e) {
    return domainFailure(e, 'getMyAgreementForms');
  }
}

/**
 * The accepted offers a deal on this listing could close, for the close page's
 * picker. Only the designated closer (or `super_admin`) may read it.
 */
export async function getCloseCandidates(listingId: string): Promise<ServerActionResult<CloseCandidatesView>> {
  const { data: actor, error } = await resolveActor();
  if (error) return { data: null, error };
  if (!couldAct(actor, 'deal.close')) return domainFailure(new Error('forbidden'), 'getCloseCandidates');
  try {
    const res = await getCloseCandidatesDomain(listingId, actor);
    const candidates = await Promise.all(
      res.candidates.map(async (c): Promise<CloseCandidateView> => ({
        ...c,
        agreement: c.agreement ? await withPhotoUrl(c.agreement) : null,
      })),
    );
    return { data: { ...res, candidates }, error: null };
  } catch (e) {
    return domainFailure(e, 'getCloseCandidates');
  }
}
