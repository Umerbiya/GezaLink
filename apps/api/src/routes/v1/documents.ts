/**
 * `/v1/documents/presign` — Phase 8 gap.
 *
 * `media.ts` covers the five public-bucket (`media`) presign actions the two
 * mobile apps already had REST equivalents for. It does not cover the private
 * `docs` bucket: `partner-app/src/services/storage.ts`'s `uploadProcessedImage`
 * (`agreements/{uid}` folder) and `uploadBase64` fallback branch still upload
 * straight to Supabase Storage today, because nothing on this side ever minted a
 * presigned PUT against `R2_DOCS_BUCKET`. `register_agreement_photo(p_agreement_id,
 * p_storage_path, p_file_hash)` already expects a pre-uploaded key — it has never
 * had a way to get one from this API.
 *
 * Same shape as `media.ts`'s photo/avatar routes: identity required, key minted
 * server-side (never client-supplied — a presigned PUT authorises exactly the key
 * it was signed for), `presignStoragePut` auto-routes to `docs` because none of
 * `agreements/`, `submissions/documents/` or `deals/` is in `PUBLIC_PREFIXES`
 * (`packages/api/src/storage.ts`).
 *
 * `deal_document` (added after the first pass shipped) covers
 * `close-deal/[offerId].tsx`'s deal-closure document upload, which the first pass
 * had routed through `broker_application` for lack of a closer-fitting purpose —
 * functionally identical (same private bucket) but mislabeled in the key path.
 * Authorization is the same trust level as `broker_application`: any
 * authenticated caller may presign, because the real authorization check is
 * `close_broker_deal_v2`'s (the RPC that actually attaches these documents to an
 * offer's deal) — replicating that check here would mean re-deriving the
 * Offer→Listing→broker relationship a second time for a route whose only job is
 * minting a write-once, short-lived URL into a bucket the caller still can't
 * read back without another signed request.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@Gezalink/database';
import { presignStoragePut } from '@Gezalink/api/storage';
import { z } from 'zod';

import { fromThrown, raiseError, UNAUTHENTICATED_ERROR } from '../../errors.ts';

const PRESIGN_TTL_SECONDS = 300;

/**
 * Who may be given an upload URL for an agreement's photo: the capturer (`filled_by_id`) or the
 * listing's designated closer. `closerId` is only looked up when the caller is not the capturer.
 */
export function mayPresignAgreementPhoto(
  actorId: string,
  filledById: string | null,
  closerId: string | null,
): boolean {
  return actorId === filledById || (closerId !== null && actorId === closerId);
}

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

function send(reply: FastifyReply, code: string): FastifyReply {
  const mapped = raiseError(code);
  return reply.code(mapped.status).send(mapped.body);
}

function docExt(contentType?: string | null): 'webp' | 'png' | 'jpg' | 'pdf' {
  if (!contentType) return 'webp';
  if (contentType.includes('pdf')) return 'pdf';
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  return 'webp';
}

function contentTypeForExt(ext: 'webp' | 'png' | 'jpg' | 'pdf'): string {
  if (ext === 'pdf') return 'application/pdf';
  return ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
}

const body = z
  .object({
    purpose: z.enum(['agreement_photo', 'broker_application', 'deal_document']),
    agreement_id: z.string().uuid().nullish(),
    lead_id: z.string().uuid().nullish(),
    content_type: z.string().max(100).nullish(),
  })
  .strict();

export async function registerDocumentRoutes(app: FastifyInstance): Promise<void> {
  app.post('/documents/presign', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const parsed = body.safeParse(req.body ?? {});
    if (!parsed.success) return send(reply, 'invalid_input');
    const { purpose, agreement_id: agreementId, lead_id: leadId, content_type: contentType } = parsed.data;

    try {
      const ext = docExt(contentType);
      let key: string;

      if (purpose === 'agreement_photo') {
        if (!agreementId) return send(reply, 'invalid_input');
        // The same two actors `register_agreement_photo` admits downstream (D10 rule 3):
        // whoever filled the agreement, and the listing's designated closer, who may
        // photograph it when the owner signs later. Anyone else gets no upload URL.
        const agreement = await prisma.agreement.findUnique({
          where: { id: agreementId },
          select: { filled_by_id: true, listing_id: true },
        });
        if (!agreement) return send(reply, 'not_found');
        let closerId: string | null = null;
        if (agreement.filled_by_id !== identity.id) {
          const rows = await prisma.$queryRaw<{ closer: string | null }[]>`
            SELECT public._designated_closer(${agreement.listing_id}::uuid)::text AS closer`;
          closerId = rows[0]?.closer ?? null;
        }
        if (!mayPresignAgreementPhoto(identity.id, agreement.filled_by_id, closerId)) {
          return send(reply, 'forbidden');
        }
        key = `agreements/${agreementId}/${crypto.randomUUID()}.${ext}`;
      } else if (purpose === 'deal_document') {
        if (!leadId) return send(reply, 'invalid_input');
        key = `deals/${leadId}/documents/${crypto.randomUUID()}.${ext}`;
      } else {
        // Broker application docs: any authenticated caller presigns into their
        // own folder — `submissions/documents/` is already a private prefix
        // (see CLAUDE.md's storage section).
        key = `submissions/documents/${identity.id}/${crypto.randomUUID()}.${ext}`;
      }

      const uploadUrl = await presignStoragePut(key, contentTypeForExt(ext), PRESIGN_TTL_SECONDS);
      return ok(reply, { upload_url: uploadUrl, object_key: key });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
