/**
 * The 84 RPC routes, generated from the registry — migration plan §3.3/§3.5.
 *
 * There is one handler here, not 84. Every route differs only in its registry
 * entry, so hand-writing them would be 84 opportunities to forget the identity
 * check, the cast table, or the error envelope. The loop below cannot forget any
 * of them, and adding an RPC is one entry in `../../rpc/http-map.ts`.
 *
 * ---------------------------------------------------------------------------
 * The order of operations is the security property
 * ---------------------------------------------------------------------------
 *   1. the function name comes from the registry — never from the request;
 *   2. `auth: 'required'` → 401 before anything touches the database;
 *   3. zod validates path + query/body, `.strict()`, against types read from the
 *      live catalog;
 *   4. `bindArgs` positions the arguments and attaches the Postgres casts;
 *   5. `callRpcAs` runs them inside one transaction as `authenticated`/`anon`;
 *   6. the SQL function authorizes the caller itself via `auth.uid()`.
 *
 * Steps 2 and 6 are both real. Step 2 is not a substitute for step 6 — the SQL
 * checks are the ones that survived the migration untouched and the ones that know
 * about brokers, owners and turn order. Step 2 just means an unauthenticated call
 * costs a 401 instead of a transaction.
 *
 * ---------------------------------------------------------------------------
 * No response validation, on purpose
 * ---------------------------------------------------------------------------
 * The exit criterion is "byte-identical payloads to PostgREST". These functions
 * build their own JSON with `jsonb_build_object`; parsing and re-serialising it
 * through a zod schema is not byte-identical, and a schema one nullable field out
 * of date would start *deleting* fields from a working response. So the payload
 * goes out exactly as Postgres produced it. See `../../rpc/registry.ts`'s header.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { callRpcAs } from '@Gezalink/api/rpc-core';

import { toRpcIdentity } from '../../context.ts';
import { fromThrown, GONE_ERROR, toHttpError, UNAUTHENTICATED_ERROR } from '../../errors.ts';
import { afterRpcCommit } from '../../rpc/after-commit.ts';
import { bindArgs, normaliseQuery } from '../../rpc/bind.ts';
import { inputSchemaFor, pathSchemaFor, RPCS, type RpcSpec } from '../../rpc/registry.ts';
import { PARTNER_RETIRED_RPCS } from '../../rpc/retired.ts';

/** `200 → { data, error: null }`, the shape `ServerActionResult<T>` already has. */
function sendOk(reply: FastifyReply, data: unknown): FastifyReply {
  return reply.code(200).send({ data, error: null });
}

function makeHandler(spec: RpcSpec) {
  // Built once per route at registration, not per request: zod schema
  // construction is not free and these are immutable.
  const pathSchema = pathSchemaFor(spec);
  const inputSchema = inputSchemaFor(spec);

  return async function handler(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const identity = req.identity;

    if (spec.auth === 'required' && !identity) {
      // Same code the database raises, so a client's existing `MESSAGES` lookup
      // renders the same copy whether the 401 came from here or from Postgres.
      return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);
    }

    const pathParsed = pathSchema.safeParse(req.params ?? {});
    if (!pathParsed.success) {
      // A bad uuid in the path is a 404-shaped mistake, but 422 is what the
      // envelope has a code for and `invalid_input` is already in both apps'
      // message maps.
      return reply.code(422).send({
        data: null,
        error: 'invalid_input',
        message: pathParsed.error.issues[0]?.message ?? 'invalid_input',
      });
    }

    const raw =
      spec.inputSource === 'query'
        ? normaliseQuery(spec, (req.query ?? {}) as Record<string, unknown>)
        : ((req.body ?? {}) as Record<string, unknown>);

    const inputParsed = inputSchema.safeParse(raw);
    if (!inputParsed.success) {
      const issue = inputParsed.error.issues[0];
      return reply.code(422).send({
        data: null,
        error: 'invalid_input',
        message: issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'invalid_input',
      });
    }

    let args;
    try {
      args = bindArgs(
        spec,
        pathParsed.data as Record<string, unknown>,
        inputParsed.data as Record<string, unknown>,
        { ip: req.ip },
      );
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.warn(m));
      return reply.code(mapped.status).send(mapped.body);
    }

    // Every RPC runs its SQL function. (A dormant Prisma re-implementation of three
    // read RPCs behind a flag was deleted in P1.5: one implementation, in SQL.)
    const result = await callRpcAs(toRpcIdentity(identity), spec.name, args, { returnsSet: spec.returnsSet });

    if (result.error) {
      const mapped = toHttpError(result.error.message, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }

    // Server-sent pushes that used to need a second client call (P1.4).
    afterRpcCommit(spec.name, pathParsed.data as Record<string, unknown>, result.data, identity?.id ?? null, (m) =>
      req.log.warn(m),
    );
    return sendOk(reply, result.data);
  };
}

/**
 * Partner-app's RPCs (`rpc/retired.ts`): 410 before the session check, validation or the database,
 * so a stale partner build always gets the same answer whether or not it is signed in.
 */
async function goneHandler(_req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  return reply.code(GONE_ERROR.status).send(GONE_ERROR.body);
}

export async function registerRpcRoutes(app: FastifyInstance): Promise<void> {
  for (const spec of Object.values(RPCS)) {
    app.route({
      method: spec.method,
      url: spec.path,
      handler: PARTNER_RETIRED_RPCS.has(spec.name) ? goneHandler : makeHandler(spec),
      // The RPC name is attached to the route config so a log line, or anything
      // walking Fastify's route table, can say which Postgres function a request
      // reached. The OpenAPI document is generated from the registry itself
      // (`scripts/generate-openapi.ts`), not from a Fastify schema — see this
      // file's header on why responses are not schema-validated.
      config: { rpc: spec.name, summary: spec.summary },
    });
  }
}
