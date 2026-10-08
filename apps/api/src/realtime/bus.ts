/**
 * Realtime → SSE, the fan-out half — migration plan §8 (Phase 5).
 *
 * ---------------------------------------------------------------------------
 * One dedicated, session-mode connection — never the pgBouncer/Prisma pool
 * ---------------------------------------------------------------------------
 * `LISTEN` is a session construct: whichever backend a connection is bound to
 * keeps hearing `NOTIFY`s for as long as that session lasts. `DATABASE_URL`
 * (`packages/database/src/client.ts`) is pgBouncer in **transaction** mode —
 * the backend behind a pooled connection can change on every statement, so a
 * `LISTEN` issued through it would silently stop being serviced the moment the
 * pooler hands the backend to someone else. That is a worse failure than an
 * error: the bell just never lights up again. `DIRECT_URL` (port 5432, one
 * real backend per `pg.Client`) is the only connection string that can hold a
 * `LISTEN`, which is why this file opens its own client rather than borrowing
 * Prisma's.
 *
 * ---------------------------------------------------------------------------
 * One Postgres channel, the topic travels in the payload
 * ---------------------------------------------------------------------------
 * A channel name is a plain identifier, not a bind parameter — `LISTEN
 * "requirements:<uuid>"` cannot be parameterised per row, and one `LISTEN` per online
 * user does not scale. `packages/database/prisma/migrations/
 * 20260929120000_realtime_notify_triggers` instead has every trigger notify
 * ONE fixed channel, `gezalink_realtime`, with a JSON payload naming the
 * topic. Fan-out to the right SSE subscribers happens here, after a cheap
 * `JSON.parse`.
 *
 * ---------------------------------------------------------------------------
 * Multi-replica note (plan §8's snippet says this out loud; worth repeating)
 * ---------------------------------------------------------------------------
 * Every API replica opens its own `LISTEN` connection and every replica's own
 * SSE clients hear from Postgres directly — nothing is relayed peer-to-peer.
 * That is what makes this safe to run with N replicas with no extra broker.
 */

import { Client } from 'pg';

const CHANNEL = 'gezalink_realtime';

type NotifyPayload = { topic: string };

function isNotifyPayload(value: unknown): value is NotifyPayload {
  return typeof value === 'object' && value !== null && typeof (value as { topic?: unknown }).topic === 'string';
}

export type Unsubscribe = () => void;

class RealtimeBus {
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;
  private stopped = false;
  private reconnectDelayMs = 1000;
  private readonly subscribers = new Map<string, Set<() => void>>();

  constructor(
    private readonly connectionString: string | undefined,
    private readonly log: (msg: string, err?: unknown) => void,
  ) {}

  /**
   * Resolves once the LISTEN connection is up, or throws. The route handler
   * awaits this **before** hijacking the response, so a misconfigured
   * `DIRECT_URL` becomes a 503 rather than an SSE stream that silently never
   * emits — the same "empty result instead of an error" failure mode the rest
   * of this migration has spent four phases designing out.
   */
  async ready(): Promise<void> {
    await this.ensureConnected();
  }

  /**
   * Register for a topic. Connecting is lazy (first call to `ready()` or
   * `subscribe()`) rather than at import time, so a boot with no traffic never
   * opens a database session it does not need, and no test that merely imports
   * this module pays for a connection.
   */
  subscribe(topic: string, onEvent: () => void): Unsubscribe {
    void this.ensureConnected().catch((err) => this.log('connect failed', err));

    let set = this.subscribers.get(topic);
    if (!set) {
      set = new Set();
      this.subscribers.set(topic, set);
    }
    set.add(onEvent);

    return () => {
      const current = this.subscribers.get(topic);
      if (!current) return;
      current.delete(onEvent);
      if (current.size === 0) this.subscribers.delete(topic);
    };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const client = this.client;
    this.client = null;
    if (client) await client.end().catch(() => {});
  }

  private async ensureConnected(): Promise<void> {
    if (this.stopped || this.client) return;
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private async connect(): Promise<void> {
    if (!this.connectionString) {
      throw new Error(
        '[realtime] DIRECT_URL is not set — LISTEN needs a direct, session-mode connection ' +
          'and cannot use the pgBouncer transaction pooler.',
      );
    }

    const client = new Client({ connectionString: this.connectionString });

    client.on('error', (err) => {
      this.log('connection error', err);
      this.client = null;
      this.scheduleReconnect();
    });
    client.on('end', () => {
      if (this.stopped) return;
      this.client = null;
      this.scheduleReconnect();
    });
    client.on('notification', (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(msg.payload);
      } catch {
        return;
      }
      if (!isNotifyPayload(parsed)) return;
      const set = this.subscribers.get(parsed.topic);
      if (!set || set.size === 0) return;
      for (const callback of set) callback();
    });

    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    this.client = client;
    this.reconnectDelayMs = 1000;
  }

  /** Exponential backoff, capped at 30s. Fired from both `error` and `end`. */
  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 30_000);
    setTimeout(() => {
      void this.ensureConnected().catch((err) => this.log('reconnect failed', err));
    }, delay);
  }
}

export const realtimeBus = new RealtimeBus(process.env.DIRECT_URL, (msg, err) => {
  console.error(`[realtime] ${msg}`, err ?? '');
});
