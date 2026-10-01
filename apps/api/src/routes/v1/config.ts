/**
 * `/v1/config/min-version` — Phase 8's forced-update gate.
 *
 * Guest-callable (no session needed to ask "am I allowed to keep running"), and
 * deliberately not backed by a database table: a version string an operator
 * bumps by redeploying with a new env var is enough for what this decides,
 * and it means a new mobile release can be gated without a migration.
 *
 * Defaults equal each app's current shipped `app.json` version, so this route
 * force-updates nobody until an operator deliberately raises the floor.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { raiseError } from '../../errors.ts';

const DEFAULTS: Record<'marketplace' | 'partner', string> = {
  marketplace: '1.0.0',
  partner: '1.0.0',
};

const ENV_KEYS: Record<'marketplace' | 'partner', string> = {
  marketplace: 'MOBILE_MIN_VERSION_MARKETPLACE',
  partner: 'MOBILE_MIN_VERSION_PARTNER',
};

const query = z.object({ app: z.enum(['marketplace', 'partner']) }).strict();

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

export async function registerConfigRoutes(app: FastifyInstance): Promise<void> {
  app.get('/config/min-version', async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = query.safeParse(req.query ?? {});
    if (!parsed.success) {
      const mapped = raiseError('invalid_input');
      return reply.code(mapped.status).send(mapped.body);
    }
    const which = parsed.data.app;
    const minVersion = process.env[ENV_KEYS[which]] || DEFAULTS[which];
    return ok(reply, { min_version: minVersion, latest_version: minVersion });
  });
}
