/**
 * dec-13 R4.1 (AUD-012): the parked-jobs console's two doors against a real database, as the real roles (the `module-harness` pattern),
 * every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * Proved here: only an Admin reads or moves parked jobs (the service and SQL both refuse a Moderator, Finance and a member); the list never
 * carries the payload and cuts the error to one short line; Replay puts a row back in the queue with its id and payload untouched and
 * Discard closes it with who did it; each writes one audit row per job, with no payload in it; a job that is not parked (done, pending,
 * already moved) is skipped; and Replay is refused whole for a kind with no handler while Discard is not.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { listParkedJobs, moveParkedJobs, OUTBOX_HANDLED_KINDS } from '../outbox';

const d = describe.skipIf(!hasDatabase);

const SECRET = 'someone@example.com';

type Row = { id: string; kind: string; attempts: number; claimed_at: Date | null; done_at: Date | null; deferred_at: Date | null; last_error: string | null; payload: unknown };

/** A parked row (fixtures run as the superuser: no application role may write the outbox directly). */
async function park(w: World, kind = 'invoice.render', over: { lastError?: string; attempts?: number } = {}): Promise<string> {
  const r = await w.one<{ id: string }>(
    `INSERT INTO job_outbox (kind, payload, attempts, claimed_at, deferred_at, last_error)
     VALUES ($1, $2::jsonb, $3, NULL, now(), $4) RETURNING id::text AS id`,
    kind, JSON.stringify({ to: SECRET, invoice_id: 'x' }), over.attempts ?? 5, over.lastError ?? 'gave up after 5 attempts: boom',
  );
  return r.id;
}

async function pending(w: World, kind = 'invoice.render'): Promise<string> {
  const r = await w.one<{ id: string }>(`INSERT INTO job_outbox (kind, payload) VALUES ($1, '{}'::jsonb) RETURNING id::text AS id`, kind);
  return r.id;
}

/** The row as the superuser sees it, then back to the request of `asProfile`. */
async function rowOf(w: World, id: string, asProfile: string): Promise<Row> {
  await w.asService();
  const row = await w.one<Row>(`SELECT id::text AS id, kind, attempts, claimed_at, done_at, deferred_at, last_error, payload FROM job_outbox WHERE id = $1::bigint`, id);
  await w.asUser(asProfile);
  return row;
}

async function auditOf(w: World, id: string, asProfile: string) {
  await w.asService();
  const rows = await w.rows<{ action: string; actor_id: string; old_value: Record<string, unknown>; new_value: Record<string, unknown>; note: string }>(
    `SELECT action, actor_id, old_value, new_value, note FROM audit_logs
      WHERE entity_type = 'job_outbox' AND (new_value ->> 'job_id') = $1 ORDER BY created_at, id`, id);
  await w.asUser(asProfile);
  return rows;
}

d('R4.1 parked jobs: the Admin console (needs DATABASE_URL)', () => {
  it('lists a parked job without its payload, the error on one line and cut to 300 characters, and never a pending or finished one', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const long = `first line\n${'x'.repeat(500)}`;
      const parked = await park(w, 'notification.send', { lastError: long, attempts: 5 });
      const waiting = await pending(w);
      const finished = (await w.one<{ id: string }>(`INSERT INTO job_outbox (kind, payload, done_at) VALUES ('notification.send', '{}'::jsonb, now()) RETURNING id::text AS id`)).id;
      const actor = await w.asUser(admin);

      const { total, jobs } = await listParkedJobs(w.tx, actor);
      const mine = jobs.find((j) => j.id === parked);
      expect(mine).toMatchObject({ kind: 'notification.send', attempts: 5, replayable: true });
      expect(mine!.last_error).toHaveLength(300);
      expect(mine!.last_error).not.toContain('\n');
      expect(total).toBeGreaterThanOrEqual(1);
      expect(jobs.some((j) => j.id === waiting || j.id === finished)).toBe(false);
      // nothing in what comes back can carry the payload
      expect(JSON.stringify(jobs)).not.toContain(SECRET);
      expect(Object.keys(mine!).sort()).toEqual(['attempts', 'created_at', 'id', 'kind', 'last_error', 'parked_at', 'replayable']);
    });
  });

  it('says a kind with no handler cannot be replayed', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const kept = await park(w, 'erpnext.invoice');
      const actor = await w.asUser(admin);
      const job = (await listParkedJobs(w.tx, actor)).jobs.find((j) => j.id === kept);
      expect(job?.replayable).toBe(false);
    });
  });

  for (const role of ['moderator', 'finance', 'user'] as const) {
    it(`refuses a ${role}, in the service and in SQL, and moves nothing`, async () => {
      await inWorld(async (w) => {
        const id = await park(w);
        const who = await w.profile(role);
        const actor = await w.asUser(who);

        expect(await w.refusal(() => listParkedJobs(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => moveParkedJobs(w.tx, actor, { ids: [id], action: 'replay' }))).toBe('forbidden');
        expect(await w.refusal(() => moveParkedJobs(w.tx, actor, { ids: [id], action: 'discard' }))).toBe('forbidden');
        // the database does not trust the service
        expect(await w.refusal(() => w.rows(`SELECT * FROM public._outbox_deferred_summary(10)`))).toContain('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT public._outbox_replay(ARRAY[$1::bigint], 'replay')`, id))).toContain('forbidden');
        expect(await w.refusal(() => w.rows(`SELECT public._outbox_replay(ARRAY[$1::bigint], 'discard')`, id))).toContain('forbidden');

        const row = await rowOf(w, id, who);
        expect(row.deferred_at).not.toBeNull();
        expect(row.done_at).toBeNull();
        expect(await auditOf(w, id, who)).toEqual([]);
      });
    });
  }

  it('refuses a suspended Admin', async () => {
    await inWorld(async (w) => {
      const id = await park(w);
      const admin = await w.profile('admin', { status: 'suspended' });
      const actor = await w.asUser(admin);
      expect(await w.refusal(() => moveParkedJobs(w.tx, actor, { ids: [id], action: 'replay' }))).toBe('account_suspended');
    });
  });

  it('Replay puts the row back in the queue with its id, payload and error kept, and audits it without the payload', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const id = await park(w, 'invoice.render', { attempts: 5 });
      const actor = await w.asUser(admin);

      expect(await moveParkedJobs(w.tx, actor, { ids: [id], action: 'replay' })).toEqual({ moved: 1 });

      const row = await rowOf(w, id, admin);
      expect(row).toMatchObject({ id, kind: 'invoice.render', attempts: 0, claimed_at: null, deferred_at: null, done_at: null });
      expect(row.payload).toEqual({ to: SECRET, invoice_id: 'x' });
      // it is claimable again: exactly the drain's predicate
      await w.asService();
      const claimable = await w.rows(`SELECT 1 FROM job_outbox WHERE id = $1::bigint AND done_at IS NULL AND deferred_at IS NULL`, id);
      expect(claimable).toHaveLength(1);
      await w.asUser(admin);

      const audit = await auditOf(w, id, admin);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: 'outbox_job_replayed', actor_id: admin, note: 'invoice.render' });
      expect(audit[0]!.new_value).toEqual({ job_id: Number(id), kind: 'invoice.render', action: 'replay' });
      expect(JSON.stringify(audit)).not.toContain(SECRET);

      // it is no longer on the list, and a second replay is a no-op, not a second audit row
      expect((await listParkedJobs(w.tx, actor)).jobs.some((j) => j.id === id)).toBe(false);
      expect(await moveParkedJobs(w.tx, actor, { ids: [id], action: 'replay' })).toEqual({ moved: 0 });
      expect(await auditOf(w, id, admin)).toHaveLength(1);
    });
  });

  it('Discard closes the row with who did it, audits it, and leaves the payload alone', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const id = await park(w, 'notification.send');
      const actor = await w.asUser(admin);

      expect(await moveParkedJobs(w.tx, actor, { ids: [id], action: 'discard' })).toEqual({ moved: 1 });

      const row = await rowOf(w, id, admin);
      expect(row.done_at).not.toBeNull();
      expect(row.last_error).toBe(`discarded by ${admin}`);
      expect(row.payload).toEqual({ to: SECRET, invoice_id: 'x' });
      const audit = await auditOf(w, id, admin);
      expect(audit.map((a) => a.action)).toEqual(['outbox_job_discarded']);
      expect(audit[0]!.old_value).toMatchObject({ kind: 'notification.send', attempts: 5 });
      expect((await listParkedJobs(w.tx, actor)).jobs.some((j) => j.id === id)).toBe(false);
      // a discarded job cannot be replayed
      expect(await moveParkedJobs(w.tx, actor, { ids: [id], action: 'replay' })).toEqual({ moved: 0 });
    });
  });

  it('moves several at once, one audit row each, and skips an id that is not parked', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const a = await park(w, 'invoice.render');
      const b = await park(w, 'message.push');
      const waiting = await pending(w);
      const actor = await w.asUser(admin);

      expect(await moveParkedJobs(w.tx, actor, { ids: [a, b, waiting, '999999999'], action: 'replay' })).toEqual({ moved: 2 });
      expect((await rowOf(w, waiting, admin)).attempts).toBe(0);
      expect(await auditOf(w, a, admin)).toHaveLength(1);
      expect(await auditOf(w, b, admin)).toHaveLength(1);
      expect(await auditOf(w, waiting, admin)).toEqual([]);
    });
  });

  it('refuses a replay of a kind with no handler as a whole, and still lets it be discarded', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const handled = await park(w, 'invoice.render');
      const unhandled = await park(w, 'erpnext.invoice');
      const actor = await w.asUser(admin);

      // raised in SQL, so it arrives as the Postgres message (the action layer reduces it to the bare code)
      expect(await w.refusal(() => moveParkedJobs(w.tx, actor, { ids: [handled, unhandled], action: 'replay' }))).toContain('outbox_kind_unhandled');
      // the good one was not moved either: the call is one transaction
      expect((await rowOf(w, handled, admin)).deferred_at).not.toBeNull();
      expect(await auditOf(w, handled, admin)).toEqual([]);

      expect(await moveParkedJobs(w.tx, actor, { ids: [unhandled], action: 'discard' })).toEqual({ moved: 1 });
      expect((await rowOf(w, unhandled, admin)).done_at).not.toBeNull();
    });
  });

  it('refuses a malformed call: an unknown action, no ids, too many, or an id that is not a number', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const call = (ids: string[], action: string) => w.refusal(() => moveParkedJobs(w.tx, actor, { ids, action: action as 'replay' }));
      expect(await call(['1'], 'delete')).toBe('invalid_input');
      expect(await call([], 'replay')).toBe('invalid_input');
      expect(await call(Array.from({ length: 101 }, (_, i) => String(i + 1)), 'replay')).toBe('invalid_input');
      expect(await call(['1; DROP TABLE job_outbox'], 'replay')).toBe('invalid_input');
      expect(await call(['0'], 'replay')).toBe('invalid_input');
      // SQL holds the same bounds
      expect(await w.refusal(() => w.rows(`SELECT public._outbox_replay(ARRAY[1::bigint], 'purge')`))).toContain('invalid_input');
      expect(await w.refusal(() => w.rows(`SELECT public._outbox_replay(ARRAY[]::bigint[], 'replay')`))).toContain('invalid_input');
    });
  });

  it('the handled kinds the console knows are all replayable in SQL', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const ids: string[] = [];
      for (const kind of OUTBOX_HANDLED_KINDS) ids.push(await park(w, kind));
      const actor = await w.asUser(admin);
      expect(await moveParkedJobs(w.tx, actor, { ids, action: 'replay' })).toEqual({ moved: OUTBOX_HANDLED_KINDS.length });
    });
  });
});

