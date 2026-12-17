/**
 * dec-13 R5.3 (finding F3, second layer): `GET /v1/events` is a cross-origin `EventSource` from the portal (`withCredentials: true`).
 * The route hijacks the reply and writes its own head, which left out the headers `@fastify/cors` had put on the reply, so the
 * browser failed every stream with `MissingAllowOriginHeader` and the inbox fell back to polling (about 20 s). curl does not
 * enforce CORS, which is why a server-side check passed while a real browser did not.
 *
 * This boots the real route behind the same CORS registration as `server.ts` (realtime, authorization and presence stubbed) and
 * opens the stream the way a browser does.
 */
import cors from '@fastify/cors';
import Fastify, { type FastifyRequest } from 'fastify';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../realtime/authorize.ts', () => ({ authorizeTopics: async () => ['inbox:11111111-1111-4111-8111-111111111111'] }));
vi.mock('../realtime/bus.ts', () => ({ realtimeBus: { ready: async () => {}, subscribe: () => () => {} } }));
vi.mock('../realtime/presence.ts', () => ({ presence: { join: () => ({ touch: () => {}, leave: () => {} }) } }));

import { registerEventsRoute } from '../routes/v1/events.ts';

const PORTAL = 'https://staging.example.test';

let app: ReturnType<typeof Fastify>;
let base: string;

beforeEach(async () => {
  app = Fastify();
  await app.register(cors, { origin: [PORTAL, 'gezalink://'], credentials: true });
  app.decorateRequest('identity', null);
  app.addHook('onRequest', async (req: FastifyRequest) => {
    (req as unknown as { identity: { id: string } }).identity = { id: '11111111-1111-4111-8111-111111111111' };
  });
  await app.register(registerEventsRoute);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await app.close();
});

/** Opens the stream like a browser's EventSource would, reads the head, then drops the connection. */
async function open(origin: string | null) {
  const ac = new AbortController();
  const res = await fetch(`${base}/events?topics=inbox:11111111-1111-4111-8111-111111111111`, {
    headers: { accept: 'text/event-stream', ...(origin ? { origin } : {}) },
    signal: ac.signal,
  });
  const head = { status: res.status, headers: res.headers };
  ac.abort();
  return head;
}

describe('GET /v1/events, cross-origin', () => {
  it('answers the portal origin with the CORS headers an EventSource with credentials needs', async () => {
    const { status, headers } = await open(PORTAL);
    expect(status).toBe(200);
    expect(headers.get('content-type')).toBe('text/event-stream');
    expect(headers.get('access-control-allow-origin')).toBe(PORTAL); // never `*` with credentials
    expect(headers.get('access-control-allow-credentials')).toBe('true');
    expect(headers.get('vary') ?? '').toMatch(/origin/i);
  });

  it('keeps the streaming headers', async () => {
    const { headers } = await open(PORTAL);
    expect(headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(headers.get('x-accel-buffering')).toBe('no');
    expect(headers.get('connection')).toBe('keep-alive'); // one line, not "keep-alive, keep-alive" from a mixed-case duplicate
  });

  it('does not grant another origin', async () => {
    const { headers } = await open('https://evil.example.test');
    expect(headers.get('access-control-allow-origin')).toBeNull();
  });
});
