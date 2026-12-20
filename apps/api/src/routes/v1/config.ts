/**
 * `GET /v1/config` — what a mobile build needs to know at boot and on every foreground (v2 S0.2):
 * `{ flags, min_supported_version, billing_enforce }`. Guest-callable; `flags` are evaluated for the
 * caller, so a signed-in beta tester sees their flags and a guest sees the public ones. The audience rules
 * themselves never leave the server.
 *
 * `/v1/config/min-version` — Phase 8's forced-update gate, kept for builds that already call it.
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

import { appConfigSchema, type AppConfig } from '@Gezalink/core-sdk';
import { evaluateFlags, flagActorFor, isBillingEnforced } from '@Gezalink/api/modules/admin';
import { withUser } from '@Gezalink/api/rpc-core';

import { toRpcIdentity } from '../../context.ts';
import { fromThrown, raiseError } from '../../errors.ts';

const DEFAULT_MIN_VERSION = '1.0.0';

/** `marketplace` is the only mobile app (partner-app was retired in S1.2); `/config` defaults to it. */
const query = z.object({ app: z.enum(['marketplace']) }).strict();
const configQuery = z.object({ app: z.enum(['marketplace']).default('marketplace') }).strict();

const minVersion = () => process.env.MOBILE_MIN_VERSION_MARKETPLACE || DEFAULT_MIN_VERSION;

const ok = (reply: FastifyReply, data: unknown) => reply.code(200).send({ data, error: null });

export async function registerConfigRoutes(app: FastifyInstance): Promise<void> {
  app.get('/config/min-version', async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = query.safeParse(req.query ?? {});
    if (!parsed.success) {
      const mapped = raiseError('invalid_input');
      return reply.code(mapped.status).send(mapped.body);
    }
    const floor = minVersion();
    return ok(reply, { min_version: floor, latest_version: floor });
  });

  app.get('/config', async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = configQuery.safeParse(req.query ?? {});
    if (!parsed.success) {
      const mapped = raiseError('invalid_input');
      return reply.code(mapped.status).send(mapped.body);
    }

    try {
      const identity = req.identity;
      // A guest needs no transaction: the flag table is read (and cached) on its own connection.
      const evaluated = identity
        ? await withUser(toRpcIdentity(identity), async (tx) => {
            const actor = await flagActorFor(tx, identity.id);
            return { flags: await evaluateFlags(actor, tx), billing: await isBillingEnforced(tx) };
          })
        : { flags: await evaluateFlags(null), billing: await isBillingEnforced() };

      const config: AppConfig = {
        flags: evaluated.flags,
        min_supported_version: minVersion(),
        billing_enforce: evaluated.billing,
      };
      const out = appConfigSchema.parse(config);
      // Per-caller, so no shared cache may keep it; the app caches it itself.
      return reply.header('cache-control', 'private, no-store').code(200).send({ data: out, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
