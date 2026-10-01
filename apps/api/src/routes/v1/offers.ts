/**
 * `/v1/offers/:id/notify` — the REST replacement for
 * `supabase/functions/notify-offer`, mirrored on `showings.ts`'s
 * `/showings/:id/notify-started` (same disposition: an Edge Function the Phase 6
 * plan's table didn't name, ported ahead of its mobile caller).
 *
 * `notifyOfferParties` (`packages/api/src/notify-offer.ts`) is already a
 * best-effort, never-throwing, in-process courtesy push — it does its own row
 * lookups and never echoes anything back to the caller, so this route does no
 * additional authorization beyond "signed in": the in-app notification row this
 * merely follows up on was already written by the authorizing RPC
 * (`submit_offer`/`respond_offer`/`withdraw_offer`/`report_fall_through`) before
 * either app calls this.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { notifyOfferParties } from '@Gezalink/api/notify-offer';

import { UNAUTHENTICATED_ERROR } from '../../errors.ts';

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

export async function registerOfferRoutes(app: FastifyInstance): Promise<void> {
  app.post('/offers/:id/notify', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const { id } = req.params as { id: string };
    await notifyOfferParties(id);
    return ok(reply, { ok: true });
  });
}
