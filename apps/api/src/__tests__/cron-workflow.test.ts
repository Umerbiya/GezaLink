/**
 * Stage 6.1 — the three workflow crons (`inquiry-expiry`, `requirement-expiry`,
 * `offer-expiry`) through the real server, and the offer SLA ghost ladder's effects.
 *
 *   - each route runs its job end to end (200 + the job's result shape);
 *   - each is refused (429 `already_running`) while ANOTHER session holds its advisory
 *     lock, and runs again once that session releases it;
 *   - after a run the lock is not left behind (the lock, the job and the unlock share
 *     one session — see `routes/internal/index.ts`);
 *   - offer-expiry: 12h reminder stamp, 48h ghost flag (status unchanged, requirement
 *     untouched, lister task for a silent lister), ghost exits (5 days; 3 logged dials),
 *     the idle TTL for a backup-queued offer, and a fresh offer left alone.
 *
 * The cron functions write through the global Prisma client, which cannot be rolled
 * back, so the whole file runs against a throwaway CLONE of `DATABASE_URL`'s database
 * (created in `beforeAll`, dropped in `afterAll`) — never the shared replica. If the
 * clone cannot be created (another session is attached to the source) it retries, then
 * fails; it does not fall back to the shared database.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { Client } from 'pg';
import type { FastifyInstance } from 'fastify';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

const SOURCE_URL = process.env.DATABASE_URL ?? '';
const SCRATCH = `cron_test_${process.pid}`;

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// CREATE/DROP DATABASE needs a role with CREATEDB: SELFHOST_SUPERUSER_URL when the gate
// runs us as gezalink_app, else DATABASE_URL itself (the dev replica connects as postgres).
// Computed only when a database is attached, so the file skips instead of throwing.
const ADMIN_URL = hasDatabase ? withDb(process.env.SELFHOST_SUPERUSER_URL ?? SOURCE_URL, 'postgres') : '';

async function admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

let app: FastifyInstance;
let db: Client; // superuser-ish session on the clone, autocommit
let scratchUrl = '';

const LOCKS = { 'inquiry-expiry': 2009, 'requirement-expiry': 2013, 'offer-expiry': 2011 } as const;

const id = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0].id as string;
const row = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

const fire = (job: string) =>
  app.inject({ method: 'POST', url: `/internal/cron/${job}`, headers: { 'x-cron-secret': process.env.CRON_SECRET! } });

describeDb('workflow crons (needs DATABASE_URL; runs on a throwaway clone)', () => {
  beforeAll(async () => {
    const source = new URL(SOURCE_URL).pathname.slice(1).split('?')[0];
    let lastError: unknown;
    for (let i = 0; i < 30; i++) {
      try {
        await admin((c) => c.query(`CREATE DATABASE ${SCRATCH} TEMPLATE "${source}"`));
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        await sleep(1000); // "source database is being accessed by other users"
      }
    }
    if (lastError) throw lastError;

    scratchUrl = withDb(SOURCE_URL, SCRATCH);
    process.env.DATABASE_URL = scratchUrl; // read by @Gezalink/database when first imported
    process.env.CRON_SECRET ??= 'test-cron-secret';
    process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
    db = new Client({ connectionString: scratchUrl, options: '-c role=service_role' });
    await db.connect();
    const { build } = await import('../server.ts');
    app = build();
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.end().catch(() => undefined);
    // The Prisma pool inside this worker still holds idle connections to the clone, and
    // `DROP DATABASE ... FORCE` would kill them under it (an unhandled pool error). So
    // hand the drop to a detached process that retries until this worker has exited.
    const script = `
      const { Client } = require('pg');
      (async () => {
        for (let i = 0; i < 60; i++) {
          const c = new Client({ connectionString: ${JSON.stringify(ADMIN_URL)} });
          try {
            await c.connect();
            await c.query('DROP DATABASE IF EXISTS ${SCRATCH}');
            await c.end();
            return;
          } catch { await c.end().catch(() => {}); await new Promise((r) => setTimeout(r, 1000)); }
        }
      })();`;
    spawn(process.execPath, ['-e', script], { cwd: process.cwd(), detached: true, stdio: 'ignore' }).unref();
  }, 60_000);

  // ---- routes + advisory locks -------------------------------------------
  describe.each(Object.entries(LOCKS))('%s', (job, lockId) => {
    it('runs end to end and answers 200', async () => {
      const res = await fire(job);
      expect(res.statusCode).toBe(200);
      expect(res.json().error).toBeNull();
      expect(res.json().data.job).toBe(job);
    });

    it('is refused with 429 while another session holds its lock, and runs once released', async () => {
      const holder = new Client({ connectionString: scratchUrl });
      await holder.connect();
      try {
        expect((await holder.query('SELECT pg_try_advisory_lock($1) AS ok', [lockId])).rows[0].ok).toBe(true);
        const refused = await fire(job);
        expect(refused.statusCode).toBe(429);
        expect(refused.json().error).toBe('already_running');
      } finally {
        await holder.query('SELECT pg_advisory_unlock($1)', [lockId]);
        await holder.end();
      }
      expect((await fire(job)).statusCode).toBe(200);
    });

    it('leaves no advisory lock behind', async () => {
      await fire(job);
      // The route sends its reply inside the transaction and unlocks in `finally`, so
      // the response can land a few ms before the unlock: poll rather than race it.
      let held = 1;
      for (let i = 0; i < 40 && held > 0; i++) {
        held = (
          await db.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = $1 AND granted`, [lockId])
        ).rows[0].n;
        if (held > 0) await sleep(50);
      }
      expect(held).toBe(0);
    });
  });

  // ---- offer-expiry: the ghost ladder ------------------------------------
  describe('offer-expiry ladder', () => {
    let advisor: string;
    let owner: string;
    let customer: string;
    let requirement: string;
    let n = 0;

    const listing = () =>
      id(
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, updated_at)
         VALUES ('Cron Listing ' || $1::text, 10000, 'apartment', 'rent', $2, 'owner_self_listed', $3, now()) RETURNING id`,
        [++n, subCity, owner],
      );
    let subCity: string;

    /** An offer on its own listing, last touched `idle` ago, in `status` (INSERTed, not transitioned). */
    const offer = async (
      status: 'submitted' | 'countered',
      idle: string,
      extra: { ghostAgo?: string; backupQueued?: boolean } = {},
    ) => {
      const l = await listing();
      const o = await id(
        `INSERT INTO offers (listing_id, occupant_count, move_in_date, initial_amount, current_amount,
                             customer_id, requirement_id, status)
         VALUES ($1, 1, current_date, 10000, 10000, $2, $3, $4::"OfferStatus") RETURNING id`,
        [l, customer, requirement, status],
      );
      await db.query(
        `UPDATE offers SET updated_at = now() - $2::interval,
                           ghost_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() - $3::interval END,
                           backup_queued_at = CASE WHEN $4 THEN now() - $2::interval END
          WHERE id = $1`,
        [o, idle, extra.ghostAgo ?? null, extra.backupQueued ?? false],
      );
      return o;
    };
    const state = (o: string) =>
      row(`SELECT status::text AS status, ghost_at IS NOT NULL AS ghost, close_reason::text AS reason,
                  reminder_sent_at IS NOT NULL AS reminded FROM offers WHERE id = $1`, [o]);

    beforeAll(async () => {
      const city = await id(`INSERT INTO cities (name) VALUES ('Cron City ' || gen_random_uuid()) RETURNING id`);
      subCity = await id(`INSERT INTO sub_cities (city_id, name) VALUES ($1, 'Cron Sub') RETURNING id`, [city]);
      advisor = await id(`INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'Cron Advisor', 'advisor') RETURNING id`);
      await db.query(`INSERT INTO advisor_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1, $2, 'active')`, [advisor, subCity]);
      owner = await id(`INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'Cron Owner', 'tenant') RETURNING id`);
      customer = await id(`INSERT INTO customers (full_name) VALUES ('Cron Customer') RETURNING id`);
      requirement = await id(
        `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, status, purpose, current_advisor_id)
         VALUES ($1, $2, $3, 'active', 'rent', $4) RETURNING id`,
        [customer, city, subCity, advisor],
      );
    });

    it('stamps the 12h reminder once, ghosts at 48h without changing the status, and spares a fresh offer', async () => {
      const fresh = await offer('submitted', '1 hour');
      const reminder = await offer('submitted', '13 hours');
      const quiet = await offer('submitted', '49 hours');
      const quietCountered = await offer('countered', '50 hours');

      const res = await fire('offer-expiry');
      expect(res.statusCode).toBe(200);
      expect(res.json().data.ghosted).toBeGreaterThanOrEqual(2);

      expect(await state(fresh)).toMatchObject({ status: 'submitted', ghost: false, reminded: false });
      expect(await state(reminder)).toMatchObject({ status: 'submitted', ghost: false, reminded: true });
      expect(await state(quiet)).toMatchObject({ status: 'submitted', ghost: true });
      expect(await state(quietCountered)).toMatchObject({ status: 'countered', ghost: true });

      // The property side was silent -> a lister task and an audit row; the advisor is told.
      expect((await row(`SELECT count(*)::int AS n FROM lister_verification_tasks WHERE offer_id = $1`, [quiet])).n).toBe(1);
      expect((await row(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'offer_ghosted'`, [quiet])).n).toBe(1);
      expect((await row(`SELECT count(*)::int AS n FROM in_app_notifications WHERE recipient_id = $1 AND template_id = 'offer_ghosted_advisor' AND payload->>'offer_id' = $2`, [advisor, quiet])).n).toBe(1);
      // A dead offer is not a dead search.
      expect((await row(`SELECT status::text AS s FROM property_requirements WHERE id = $1`, [requirement])).s).toBe('active');

      // Idempotent: a second sweep does not ghost them again or re-send the reminder.
      const again = await fire('offer-expiry');
      expect(again.json().data.ghosted).toBe(0);
    });

    it('exits a ghost after 5 days, and after 3 logged dials; the requirement stays active', async () => {
      const old = await offer('submitted', '6 days', { ghostAgo: '5 days 1 hour' });
      const dialled = await offer('countered', '3 days', { ghostAgo: '1 day' });
      const waiting = await offer('submitted', '3 days', { ghostAgo: '1 day' });
      for (let i = 0; i < 3; i++) {
        await db.query(
          `INSERT INTO on_behalf_actions (agent_id, offer_id, action_type, on_behalf_of, call_outcome, verbal_consent_note)
           SELECT $1, $2, 'ghost_call_attempt', 'owner', 'unreachable_documented', 'nobody picked up'`,
          [advisor, dialled],
        );
      }
      const dials = (await row(`SELECT count(*)::int AS n FROM on_behalf_actions WHERE offer_id = $1 AND action_type = 'ghost_call_attempt'`, [dialled])).n;
      expect(dials, 'fixture: the dials must have been inserted').toBe(3);

      const res = await fire('offer-expiry');
      expect(res.json().data.ghostExpired).toBeGreaterThanOrEqual(2);

      expect(await state(old)).toMatchObject({ status: 'expired', reason: 'ghost_exit' });
      expect(await state(dialled)).toMatchObject({ status: 'expired', reason: 'ghost_exit' });
      expect(await state(waiting)).toMatchObject({ status: 'submitted', ghost: true });
      expect((await row(`SELECT status::text AS s FROM property_requirements WHERE id = $1`, [requirement])).s).toBe('active');
    });

    it('expires a backup-queued offer only after the idle TTL (and the ladder never ghosts it)', async () => {
      const queuedFresh = await offer('submitted', '5 days', { backupQueued: true });
      const queuedStale = await offer('submitted', '31 days', { backupQueued: true });
      const res = await fire('offer-expiry');
      expect(res.json().data.ttlExpired).toBeGreaterThanOrEqual(1);
      expect(await state(queuedFresh)).toMatchObject({ status: 'submitted', ghost: false });
      expect(await state(queuedStale)).toMatchObject({ status: 'expired', reason: 'ttl_elapsed' });
    });
  });
});
