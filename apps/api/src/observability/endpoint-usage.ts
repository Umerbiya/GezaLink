/**
 * `endpoint_called` (v2 S0.6): which v1 endpoints shipped mobile builds still call.
 *
 * Stage 1 deletes most of the v1 RPC surface, but a build already in a user's hand keeps calling what it
 * was compiled against. The compatibility window is "until the count for this route, on a supported app
 * version, is zero" — and that needs a measurement, not a guess. This hook emits one structured log line
 * per answered `/v1/*` request; `infra/scripts/v1-endpoint-usage.sh` turns the lines into counts per route
 * per app version.
 *
 * - **`route` is the route pattern, never the URL.** `/v1/rpc/get_listing`, or `/v1/listings/:id` for a
 *   direct read. A raw URL would put an id in every line and turn "count per route" into "count per row".
 *   Requests that matched no route (404s, scanners) are not logged: there is no route to count them under.
 * - **`app_version` comes from `x-app-version`**, sent by `@Gezalink/api-client` when the app passes
 *   `appVersion`. It is client-supplied, so it is clamped to a short safe token: an unbounded value is a
 *   log-injection vector and an unbounded label for whatever aggregates the lines. A build too old to send
 *   the header counts as `unknown`, which is itself the answer to "who is still on a pre-S0.6 build".
 * - **Sampled**, so a busy day does not double the log volume. Every line carries `sample_rate`, and the
 *   script weights each line by `1 / sample_rate`, so counts stay estimates of the real number. Sampling is
 *   per request, uniform, with no bias toward errors: a route's share must not depend on how often it fails.
 * - It never throws. Observability that can fail a request is worse than none.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const ENDPOINT_CALLED = 'endpoint_called';

export type EndpointKind = 'rpc' | 'contract' | 'direct';

export type EndpointCalled = {
  event: typeof ENDPOINT_CALLED;
  route: string;
  kind: EndpointKind;
  /** The Postgres function (`rpc`) or contract name (`contract`); absent for a direct read. */
  name?: string;
  method: string;
  status: number;
  app: string;
  app_version: string;
  platform: string;
  authed: boolean;
  duration_ms: number;
  sample_rate: number;
};

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/;

/** A header value as a short, safe label; anything else is `unknown` (absent) or `invalid` (hostile). */
export function cleanLabel(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === '') return 'unknown';
  const trimmed = raw.trim();
  return TOKEN.test(trimmed) ? trimmed.toLowerCase() : 'invalid';
}

/** `0` disables, `1` logs everything; unparseable input falls back rather than silently disabling. */
export function parseSampleRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

export function describeEndpoint(req: FastifyRequest, reply: FastifyReply, sampleRate: number): EndpointCalled | null {
  const route = req.routeOptions?.url;
  if (!route || !route.startsWith('/v1/')) return null;
  const config = (req.routeOptions.config ?? {}) as { rpc?: string; contract?: string };
  const kind: EndpointKind = config.rpc ? 'rpc' : config.contract ? 'contract' : 'direct';
  return {
    event: ENDPOINT_CALLED,
    route,
    kind,
    ...(config.rpc ?? config.contract ? { name: config.rpc ?? config.contract } : {}),
    method: req.method,
    status: reply.statusCode,
    app: cleanLabel(req.headers['x-app-name']),
    app_version: cleanLabel(req.headers['x-app-version']),
    platform: cleanLabel(req.headers['x-app-platform']),
    authed: Boolean(req.identity),
    duration_ms: Math.round(reply.elapsedTime),
    sample_rate: sampleRate,
  };
}

export function registerEndpointUsage(
  app: FastifyInstance,
  opts: { sampleRate: number; random?: () => number },
): void {
  const { sampleRate } = opts;
  const random = opts.random ?? Math.random;
  if (sampleRate <= 0) return;

  app.addHook('onResponse', async (req, reply) => {
    try {
      if (sampleRate < 1 && random() >= sampleRate) return;
      const event = describeEndpoint(req, reply, sampleRate);
      if (event) req.log.info(event, ENDPOINT_CALLED);
    } catch {
      // never fail a response over a log line
    }
  });
}
