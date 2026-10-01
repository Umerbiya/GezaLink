/**
 * `/v1/showings/*` — migration plan Phase 6.
 *
 * One route today: `POST /v1/showings/:id/notify-started`, the REST replacement
 * for `supabase/functions/notify-showing-started` (a sixth Edge Function the
 * plan's §6 disposition table omits entirely — see `notify-showing.ts`'s header).
 *
 * `partner-app/src/services/showings.ts` still calls the Supabase Edge Function
 * directly, so this route has no caller until Phase 8 swaps that transport. It
 * is built now, not then, for the same reason Phase 4 ported the video-presign
 * actions ahead of the mobile client swap: one implementation, ready in advance.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { notifyShowingStarted } from '@Gezalink/api/notify-showing';

import { fromThrown, raiseError, UNAUTHENTICATED_ERROR } from '../../errors.ts';

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

function send(reply: FastifyReply, code: string): FastifyReply {
  const mapped = raiseError(code);
  return reply.code(mapped.status).send(mapped.body);
}

export async function registerShowingRoutes(app: FastifyInstance): Promise<void> {
  app.post('/showings/:id/notify-started', async (req: FastifyRequest, reply: FastifyReply) => {
    const identity = req.identity;
    if (!identity) return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);

    const { id } = req.params as { id: string };

    try {
      const result = await notifyShowingStarted(id, identity.id);
      if (result.error) return send(reply, result.error);
      return ok(reply, result.data);
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
