/**
 * Per-request identity — migration plan §3.2's other half.
 *
 * `packages/api/src/rpc-core.ts` owns the *mechanism* (transaction, `SET LOCAL
 * ROLE`, `request.jwt.claims`, casts, error unwrapping). All this file does is
 * answer "who is calling", which is the one thing the portal and the API cannot
 * share: the portal reads `next/headers`, and a Fastify request has neither.
 *
 * ---------------------------------------------------------------------------
 * One Better Auth instance, not two
 * ---------------------------------------------------------------------------
 * The plan's §3.1 constructs the instance in `apps/api/src/auth/`. Phase 2 already
 * had to move it (phase-2-findings §2): `packages/auth` exports a *factory*, and
 * the singleton is built in `packages/api/src/auth-server.ts` so the portal can
 * reach identity in-process. A second instance here would mean two JWKS caches,
 * two in-memory rate-limit counters, and two copies of the `session.create`
 * hook that stamps `portalRole` onto a session — divergent state for the same
 * sessions table. So this imports that singleton, and §3.1's route mount serves
 * `auth.handler` from it.
 *
 * ---------------------------------------------------------------------------
 * Bearer first, cookie second — and why both
 * ---------------------------------------------------------------------------
 * Mobile sends `Authorization: Bearer <token>`; that is what the `bearer()` plugin
 * in `packages/auth/src/index.ts` is for, and what `marketplace-app` /
 * `partner-app` will send in Phase 8 instead of a Supabase session. The portal and
 * a browser send a cookie. `auth.api.getSession()` handles both from the same
 * header bag, so nothing here has to parse a token — which is deliberate: hand-rolled
 * JWT verification is how an API ends up trusting an unsigned `sub`.
 *
 * The one transformation is `isSyntheticPhoneEmail`, applied for the same reason
 * `packages/api/src/auth.ts` applies it: a phone-only account carries a synthetic
 * `<msisdn>@phone.gezalink.invalid` address that must never be shown to anyone or
 * written into a claim that a function might echo back.
 */

import type { FastifyRequest } from 'fastify';
import { auth } from '@Gezalink/api/auth-server';
import { isSyntheticPhoneEmail } from '@Gezalink/auth';
import type { RpcIdentity } from '@Gezalink/api/rpc-core';

export type RequestIdentity = {
  id: string;
  email: string | null;
  phone: string | null;
  /** When the caller's session was minted (a sign-in). Account deletion asks for a recent one (R3.1). `null` when the session carries none. */
  session_created_at: Date | null;
  /** The stored token of that session (not the signed value a client sends), to keep it while the others are dropped. */
  session_token?: string | null;
};

/**
 * Convert Fastify's header bag into the `Headers` object Better Auth reads.
 *
 * Multi-value headers are joined with `, ` per RFC 9110 rather than dropped —
 * a chunked cookie jar (which Better Auth produces for a large session) arrives
 * as an array from Node's HTTP parser, and taking only the first chunk yields a
 * cookie that fails signature verification, i.e. a silently signed-out user.
 */
export function toWebHeaders(req: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  return headers;
}

/**
 * Resolve the caller, or `null` for a guest.
 *
 * Never throws: a malformed cookie, an expired token or an unreachable session
 * store all mean "not signed in". That is the right default here because the
 * *authorization* decision is made twice downstream — once by the route's
 * `auth: 'required'` (a 401), and once inside the SQL function itself via
 * `auth.uid()`. A guest identity therefore fails closed rather than escalating.
 */
export async function resolveIdentity(req: FastifyRequest): Promise<RequestIdentity | null> {
  try {
    const session = await auth.api.getSession({ headers: toWebHeaders(req) });
    if (!session?.user) return null;

    const u = session.user as {
      id: string;
      email: string;
      phoneNumber?: string | null;
    };

    const current = session.session as { createdAt?: Date | string; token?: string } | undefined;
    const createdAt = current?.createdAt;
    const created = createdAt ? new Date(createdAt) : null;

    return {
      id: u.id,
      email: isSyntheticPhoneEmail(u.email) ? null : u.email,
      phone: u.phoneNumber ?? null,
      session_created_at: created && !Number.isNaN(created.getTime()) ? created : null,
      session_token: current?.token ?? null,
    };
  } catch (error) {
    req.log.warn({ err: error }, 'session resolution failed; treating request as anonymous');
    return null;
  }
}

/** The shape `rpc-core` wants. */
export function toRpcIdentity(identity: RequestIdentity | null): RpcIdentity {
  return identity ? { id: identity.id, email: identity.email } : null;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the `identity` hook in `server.ts` on every `/v1/*` request. */
    identity: RequestIdentity | null;
  }
  interface FastifyContextConfig {
    /** The Postgres function this route calls. Set by `registerRpcRoutes`. */
    rpc?: string;
    /** The contract this route serves (`locations.listCities`). Set by `registerContractRoutes`. */
    contract?: string;
    /** One-line description, carried from the registry for logs and tooling. */
    summary?: string;
  }
}
