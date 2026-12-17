/**
 * `GET /v1/events` — migration plan §8 (Phase 5, Realtime → SSE).
 *
 * Six Supabase Realtime subscriptions collapse into one endpoint because all
 * six are the same shape: "something changed, refetch" — none of them needs
 * the changed row's payload, so the event body is always `{}` and the topic
 * name is the whole signal. Three of the six are the portal's; this phase's
 * exit criteria are all portal-side (§8: bell badge, requirements,
 * verifications, reconnect, no cross-user leak). The other three are mobile
 * subscriptions that stay on Supabase Realtime until Phase 8 moves the mobile
 * apps' transport — wiring them to this endpoint now would be dead code
 * against a database connection they don't yet use.
 *
 * `authorizeTopics` runs before the connection is accepted, from the query
 * string alone — see `../../realtime/authorize.ts` for why that check exists
 * at all and what it must refuse.
 */

import type { FastifyInstance } from 'fastify';

import { UNAUTHENTICATED_ERROR } from '../../errors.ts';
import { authorizeTopics } from '../../realtime/authorize.ts';
import { realtimeBus } from '../../realtime/bus.ts';
import { presence } from '../../realtime/presence.ts';

/** Nginx buffers SSE by default; without this header, events arrive in batches. */
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;

/** Comfortably under the 60s `proxy_read_timeout` the Nginx config uses. */
const HEARTBEAT_MS = 25_000;

export async function registerEventsRoute(app: FastifyInstance): Promise<void> {
  app.get('/events', async (req, reply) => {
    if (!req.identity) {
      return reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);
    }

    const rawTopics = String((req.query as Record<string, unknown> | undefined)?.topics ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const topics = await authorizeTopics(req.identity, rawTopics);
    if (topics.length === 0) {
      return reply.code(403).send({ data: null, error: 'forbidden', message: 'forbidden' });
    }

    try {
      await realtimeBus.ready();
    } catch (error) {
      req.log.error({ err: error }, 'realtime bus unavailable');
      return reply
        .code(503)
        .send({ data: null, error: 'realtime_unavailable', message: 'realtime_unavailable' });
    }

    // Fastify would otherwise try to send its own reply once this handler
    // returns; `hijack()` tells it the raw `res` is now ours for the life of
    // the connection.
    reply.hijack();
    const res = reply.raw;
    // `hijack()` skips Fastify's own writing of the reply headers, so what `@fastify/cors` and helmet set on `reply` (the portal's
    // `EventSource` is cross-origin and sends credentials) would never leave the process: the browser refused every stream with
    // `MissingAllowOriginHeader` and the inbox fell back to polling (dec-13 R5.3 F3). The streaming headers win on a clash.
    const head: Record<string, string | number | string[]> = {};
    for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) head[name.toLowerCase()] = value;
    for (const [name, value] of Object.entries(SSE_HEADERS)) head[name.toLowerCase()] = value; // lower-cased: one line per header
    res.writeHead(200, head);
    res.write(': connected\n\n');

    const unsubscribes = topics.map((topic) =>
      realtimeBus.subscribe(topic, () => {
        res.write(`event: ${topic}\ndata: {}\n\n`);
      }),
    );

    // A thread held open is a reader who needs no push for it (S5.1); each beat keeps the entry fresh.
    const joined = topics
      .filter((t) => t.startsWith('conversation:'))
      .map((t) => presence.join(t.slice('conversation:'.length), req.identity!.id));

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
      for (const j of joined) j.touch();
    }, HEARTBEAT_MS);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      for (const unsubscribe of unsubscribes) unsubscribe();
      for (const j of joined) j.leave();
    };
    req.raw.on('close', cleanup);
    res.on('error', cleanup);
  });
}
