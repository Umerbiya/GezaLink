/**
 * Agent inventory import, Phase 1: the migration `20261229100000_v2_imports` against a real database, as the real roles (`authenticated` with the
 * caller's claims, so row security, the SQL doors and the guard triggers are all in play), every test rolled back. Needs `DATABASE_URL` pointed at
 * a database built from the migrations through `20261229100000_v2_imports`.
 *
 * Proved here: who may use it (Admin only, an active one, behind the flag; the other roles and a suspended Admin are refused by the service and
 * by SQL alike; no application role reads or writes the tables); which accounts it may write for (an active agency account only, never staff, never
 * the Admin); the dry run's classification of a row (new, updated, unchanged, skipped, review-required, failed) and that the commit re-checks it
 * under the listing's lock; that a commit is idempotent and makes a DRAFT owned by the agency that no entitlement, order or job touches; that an
 * edited, live, in-review or closed listing is never overwritten and that nothing missing from a later sheet is ever changed; the media doors (the
 * limits, the same file twice, the same bytes twice, the 20-photo cap in SQL, the video trigger for a draft, one staged file attached once);
 * rollback (only an untouched draft this batch created); and the three guard graphs.
 */
import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { resetFlagCache } from '../../admin/flags';
import { MAX_PHOTO_BYTES, MAX_VIDEO_BYTES } from '../../listings/media';
import { MAX_PHOTOS } from '../../listings/rules';
import {
  attachImportMedia, commitImportRow, createImportBatch, declareImportMedia, decideImportRow, discardImportMedia, failImportRow, getImportBatch,
  getImportMediaFinalKey, listImportBatches, listImportRows, markImportMediaUploaded, moveImportBatch, recordImportMediaVerification,
  rollbackImportBatch, saveImportRows, searchImportAgencies, setImportMediaUploadId, type ImportRowInput,
} from '../service';
import {
  finalKey, IMPORT_MAX_PHOTO_BYTES, IMPORT_MAX_PHOTOS, IMPORT_MAX_ROWS, IMPORT_MAX_VIDEO_BYTES, IMPORT_MEDIA_STATES, IMPORT_MEDIA_TYPES, IMPORT_ROW_STATES,
  IMPORT_BATCH_STATUSES, stagingKey,
} from '../rules';
import { IMPORT_BATCH_EDGES, IMPORT_BATCH_TERMINAL, IMPORT_MEDIA_EDGES, IMPORT_MEDIA_TERMINAL, IMPORT_ROW_EDGES } from '../transitions';

const d = describe.skipIf(!hasDatabase);

// ---------------------------------------------------------------------------------------------------------------------
// a world: an admin, an agency account, the flag on
// ---------------------------------------------------------------------------------------------------------------------

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hashOf = (c: unknown) => sha(JSON.stringify(c));

interface Scene {
  admin: string;
  agency: string;
  sub: string;
}

async function flag(w: World, on: boolean): Promise<void> {
  await w.asService();
  await w.rows(`UPDATE feature_flags SET enabled = $1 WHERE key = 'v2_imports'`, on);
  resetFlagCache();
}

async function agencyAccount(w: World, over: { status?: string } = {}): Promise<string> {
  const id = await w.profile('user', { status: over.status, name: 'T agency' });
  await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, id);
  await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'T Realty', $2)`, id, `t-realty-${id.slice(0, 8)}`);
  return id;
}

async function scene(w: World): Promise<Scene> {
  await w.asService();
  const admin = await w.profile('admin', { name: 'T admin' });
  const agency = await agencyAccount(w);
  const sub = await w.subCity();
  await flag(w, true);
  return { admin, agency, sub };
}

const content = (s: Scene, over: Record<string, unknown> = {}) => ({
  title: 'Two bedroom apartment in Bole',
  description: 'English text.\n\nአማርኛ ጽሑፍ።',
  price: 45000,
  purpose: 'rent',
  property_type: 'apartment',
  sub_city_id: s.sub,
  bedrooms: 2,
  bathrooms: 1,
  is_furnished: true,
  i18n: { title: { en: 'Two bedroom apartment in Bole', am: 'ባለ ሁለት መኝታ' } },
  ...over,
});

const row = (s: Scene, n: number, ref: string, over: Record<string, unknown> = {}, extra: Partial<ImportRowInput> = {}): ImportRowInput => {
  const c = content(s, over);
  return { row_number: n, external_ref: ref, content: c, content_hash: hashOf(c), ...extra };
};

async function admin(w: World, s: Scene) {
  await w.asService();
  return w.asUser(s.admin);
}

async function refused<T>(w: World, fn: () => Promise<T>): Promise<string> {
  const code = await w.refusal(fn);
  expect(code, 'expected a refusal').not.toBeNull();
  return code!;
}

/** A draft batch holding `rows`, confirmed, ready to commit. */
async function readyBatch(w: World, s: Scene, rows: ImportRowInput[]): Promise<string> {
  const a = await admin(w, s);
  const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency, label: 'Phase 1 test', file_name: 'inventory.xlsx', sheet_sha256: sha('sheet') });
  await saveImportRows(w.tx, a, { batch_id: id, rows });
  return id;
}

async function confirm(w: World, s: Scene, batch: string) {
  return moveImportBatch(w.tx, await admin(w, s), { batch_id: batch, to: 'committing' });
}

/** Runs `fn` as the privileged role, then puts the session back as it was (the caller's role and claims), so a read does not log the Admin out. */
async function peek<T>(w: World, fn: () => Promise<T>): Promise<T> {
  const st = await w.one<{ role: string; claims: string }>(`SELECT current_user AS role, coalesce(current_setting('request.jwt.claims', true), '') AS claims`);
  await w.asService();
  try {
    return await fn();
  } finally {
    await w.tx.$executeRawUnsafe(st.role === 'authenticated' ? `SET LOCAL ROLE authenticated` : `SET LOCAL ROLE NONE`);
    await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', $1, true)`, st.claims);
  }
}

const rowIdOf = (w: World, batch: string, ref: string): Promise<string> =>
  peek(w, async () => (await w.one<{ id: string }>(`SELECT id FROM import_rows WHERE batch_id = $1::uuid AND lower(external_ref) = lower($2)`, batch, ref)).id);

async function commitAll(w: World, s: Scene, batch: string) {
  const a = await admin(w, s);
  const out: Record<string, Awaited<ReturnType<typeof commitImportRow>>> = {};
  for (const r of (await listImportRows(w.tx, a, { batch_id: batch, limit: 200 })).items) {
    if (r.state !== 'committed' && r.outcome !== 'failed') out[r.external_ref] = await commitImportRow(w.tx, a, r.id);
  }
  return out;
}

const listingOf = (w: World, ref: string, owner: string) =>
  peek(w, () => listingRow(w, ref, owner));

function listingRow(w: World, ref: string, owner: string) {
  return w.one<{ id: string; status: string; title: string; owner_id: string; price: string; external_ref: string; imported_by_id: string; import_batch_id: string }>(
    `SELECT id, status::text AS status, title, owner_id, price::text AS price, external_ref, imported_by_id, import_batch_id FROM listings WHERE owner_id = $1::uuid AND lower(external_ref) = lower($2)`,
    owner, ref,
  );
}

/** Sets a listing's status the way a fixture does: as the superuser, triggers off (the status guard has no edge from a draft to most of these). */
async function forceStatus(w: World, where: string, status: string, ...params: unknown[]): Promise<void> {
  await peek(w, async () => {
    await w.tx.$executeRawUnsafe('SET LOCAL ROLE NONE');
    await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await w.rows(`UPDATE listings SET status = '${status}'::"ListingStatus" WHERE ${where}`, ...params);
    await w.tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
  });
}

const count = (w: World, sql: string, ...params: unknown[]): Promise<number> =>
  peek(w, async () => Number((await w.one<{ n: string }>(`SELECT count(*)::text AS n FROM (${sql}) x`, ...params)).n));

// ---------------------------------------------------------------------------------------------------------------------
// who may use it
// ---------------------------------------------------------------------------------------------------------------------

d('imports: access', () => {
  it('only an Admin, with the flag on: every other role is forbidden, a suspended Admin is refused, the flag off is feature_disabled', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const fin = await w.profile('finance');
      const user = await w.profile('user');
      for (const who of [mod, fin, user]) {
        const a = await w.asUser(who);
        expect(await refused(w, () => createImportBatch(w.tx, a, { owner_id: s.agency })), who).toBe('forbidden');
        expect(await refused(w, () => listImportBatches(w.tx, a)), who).toBe('forbidden');
      }
      // SQL repeats the role check: a Moderator calling the door directly, with no service in between
      await w.asUser(mod);
      expect(await refused(w, () => w.rows(`SELECT public._import_create_batch($1::uuid)`, s.agency))).toMatch(/forbidden/);
      expect(await refused(w, () => w.rows(`SELECT * FROM public._import_batches_search()`))).toMatch(/forbidden/);
      expect(await refused(w, () => w.rows(`SELECT public._import_media_get($1::uuid)`, s.agency))).toMatch(/forbidden/);

      const a = await admin(w, s);
      await flag(w, false);
      const a2 = await admin(w, s);
      expect(await refused(w, () => createImportBatch(w.tx, a2, { owner_id: s.agency }))).toBe('feature_disabled');
      expect(a.role).toBe('admin');

      await flag(w, true);
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, s.admin);
      const suspended = await w.asUser(s.admin);
      expect(await refused(w, () => createImportBatch(w.tx, suspended, { owner_id: s.agency }))).toBe('account_suspended');
      // and straight at SQL, past the service's own check
      expect(await refused(w, () => w.rows(`SELECT public._import_create_batch($1::uuid)`, s.agency))).toMatch(/account_suspended/);
    }));

  it('no application role reads or writes the tables; the Admin gets through the doors only', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await admin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      await w.asUser(s.admin);
      for (const t of ['import_batches', 'import_rows', 'import_media', 'import_events']) {
        expect(await refused(w, () => w.rows(`SELECT 1 FROM ${t}`)), t).toMatch(/permission denied/);
      }
      expect(await refused(w, () => w.rows(`INSERT INTO import_batches (owner_id, created_by) VALUES ($1::uuid, $1::uuid)`, s.agency))).toMatch(/permission denied/);
      expect(await refused(w, () => w.rows(`UPDATE import_batches SET label = 'x' WHERE id = $1::uuid`, id))).toMatch(/permission denied/);
      // the helpers are for the doors: not callable by a session
      expect(await refused(w, () => w.rows(`SELECT public._import_set_batch_status($1::uuid, 'cancelled')`, id))).toMatch(/permission denied/);
      expect(await refused(w, () => w.rows(`SELECT * FROM public._import_classify($1::uuid, 'x', $2)`, s.agency, sha('x')))).toMatch(/permission denied/);
      // an admin cannot write a listing for the agency by hand either: that is what the door is for
      expect(
        await refused(w, () =>
          w.rows(
            `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at) VALUES ('x', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now())`,
            s.sub, s.agency,
          ),
        ),
      ).toMatch(/row-level security|permission denied/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// which accounts
// ---------------------------------------------------------------------------------------------------------------------

d('imports: the owner of the listings', () => {
  it('an active agency account is the only owner: an individual, staff, a suspended, a removed account and a stranger are refused, by code', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const individual = await w.profile('user');
      await w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, individual);
      const noType = await w.profile('user');
      const suspended = await agencyAccount(w, { status: 'suspended' });
      const removed = await agencyAccount(w, { status: 'deleted' });
      const mod = await w.profile('moderator');
      const a = await admin(w, s);
      const cases: [string, string][] = [
        [individual, 'owner_not_agency'], [noType, 'owner_not_agency'], [suspended, 'owner_not_active'], [removed, 'owner_not_found'],
        [mod, 'owner_is_staff'], [s.admin, 'owner_is_staff'], ['00000000-0000-4000-8000-000000000001', 'owner_not_found'],
      ];
      for (const [owner, code] of cases) expect(await refused(w, () => createImportBatch(w.tx, a, { owner_id: owner })), owner).toBe(code);
      // an account_type of agency without an agency profile is not an agency account
      await w.asService();
      const bare = await w.profile('user');
      await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, bare);
      const a2 = await admin(w, s);
      expect(await refused(w, () => createImportBatch(w.tx, a2, { owner_id: bare }))).toBe('owner_not_agency');
      const ok = await createImportBatch(w.tx, a2, { owner_id: s.agency, label: '  Spring inventory ' });
      const detail = await getImportBatch(w.tx, a2, ok.id);
      expect(detail).toMatchObject({ owner_id: s.agency, created_by: s.admin, status: 'draft', source_kind: 'agency', origin: 'admin_upload', label: 'Spring inventory', owner_eligible: true });
    }));

  it('the picker finds agency accounts by business name, slug or id, lists an account it cannot import for last with its reason, and is Admin only', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const suspended = await agencyAccount(w, { status: 'suspended' });
      const a = await admin(w, s);
      const hits = await searchImportAgencies(w.tx, a, { q: 'T Realty', limit: 25 });
      const mine = hits.find((h) => h.profile_id === s.agency)!;
      expect(mine).toMatchObject({ business_name: 'T Realty', ineligible_reason: null, import_batches: 0 });
      expect(hits.find((h) => h.profile_id === suspended)).toMatchObject({ ineligible_reason: 'owner_not_active' });
      expect(hits.findIndex((h) => h.profile_id === s.agency)).toBeLessThan(hits.findIndex((h) => h.profile_id === suspended));
      expect((await searchImportAgencies(w.tx, a, { q: s.agency })).map((h) => h.profile_id)).toEqual([s.agency]);
      expect((await searchImportAgencies(w.tx, a, { q: mine.slug })).map((h) => h.profile_id)).toContain(s.agency);
      // a wildcard is text, not a pattern
      expect(await searchImportAgencies(w.tx, a, { q: '%' })).toEqual([]);
      expect(await searchImportAgencies(w.tx, a, { q: 'no such agency xyz' })).toEqual([]);
      await createImportBatch(w.tx, a, { owner_id: s.agency });
      expect((await searchImportAgencies(w.tx, a, { q: s.agency }))[0]!.import_batches).toBe(1);
      // a person with an agency account is no Admin, and neither is anyone signed out
      await w.asService();
      const other = await w.asUser(s.agency);
      expect(await refused(w, () => searchImportAgencies(w.tx, other, { q: 'T' }))).toBe('forbidden');
      expect(await refused(w, () => w.rows(`SELECT * FROM public._import_agencies_search('T')`))).toMatch(/forbidden/);
    }));

  it('an owner who stops being eligible stops the import: confirm and commit are refused and the row fails retryably', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      await confirm(w, s, batch);
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, s.agency);
      const a = await admin(w, s);
      const rid = await rowIdOf(w, batch, 'A-1');
      const r = await commitImportRow(w.tx, a, rid);
      expect(r).toMatchObject({ outcome: 'failed', code: 'owner_not_active' });
      expect(await count(w, `SELECT 1 FROM listings WHERE external_ref = 'A-1'`)).toBe(0);
      // reinstated, the same row commits (failed -> committed)
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'active' WHERE id = $1::uuid`, s.agency);
      const a2 = await admin(w, s);
      expect(await commitImportRow(w.tx, a2, rid)).toMatchObject({ outcome: 'new' });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the dry run
// ---------------------------------------------------------------------------------------------------------------------

d('imports: saving the sheet (the dry run)', () => {
  it('classifies each row: new, failed (the caller found errors, or the server check does), skipped (a reference twice); a corrected row replaces', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await admin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      const counts = await saveImportRows(w.tx, a, {
        batch_id: id,
        rows: [
          row(s, 1, 'A-1'),
          row(s, 2, 'A-2', {}, { errors: [{ field: 'price', code: 'invalid_price' }] }),
          row(s, 3, 'A-3', { title: undefined }),
          row(s, 4, 'a-1'), // the same reference as row 1, other case
          row(s, 5, 'A-5', { purpose: 'barter' }),
          row(s, 6, 'A-6', { sub_city_id: '00000000-0000-4000-8000-000000000002' }),
        ],
      });
      expect(counts.rows).toEqual({ new: 1, failed: 4, skipped: 1 });
      const page = (await listImportRows(w.tx, a, { batch_id: id })).items;
      const by = Object.fromEntries(page.map((r) => [r.row_number, r]));
      expect(by[1]).toMatchObject({ outcome: 'new', state: 'staged' });
      expect(by[2]).toMatchObject({ outcome: 'failed', error_code: 'validation_failed' });
      expect(by[3]).toMatchObject({ outcome: 'failed', error_code: 'missing_title' });
      expect(by[4]).toMatchObject({ outcome: 'skipped', plan_reason: 'duplicate_in_sheet' });
      expect(by[5]).toMatchObject({ outcome: 'failed', error_code: 'invalid_purpose' });
      expect(by[6]).toMatchObject({ outcome: 'failed', error_code: 'invalid_sub_city' });
      // the English and Amharic fields stay apart in the stored row
      expect((by[1]!.content.i18n as { title: { en: string; am: string } }).title).toEqual({ en: 'Two bedroom apartment in Bole', am: 'ባለ ሁለት መኝታ' });

      // the corrected sheet: row 2 now valid (failed -> staged), row 1 dropped, so row 4 stops being a duplicate
      const fixed = await saveImportRows(w.tx, a, { batch_id: id, replace: true, rows: [row(s, 2, 'A-2'), row(s, 4, 'a-1')] });
      expect(fixed.rows).toEqual({ new: 2 });
      expect(await count(w, `SELECT 1 FROM import_rows WHERE batch_id = $1::uuid`, id)).toBe(2);
    }));

  it('a sheet over the limit, a malformed row and a batch that is not a draft are refused whole', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await admin(w, s);
      const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      const many = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => row(s, i + 1, `R-${i}`));
      expect(await refused(w, () => saveImportRows(w.tx, a, { batch_id: id, rows: many }))).toBe('invalid_input');
      await saveImportRows(w.tx, a, { batch_id: id, rows: many.slice(0, IMPORT_MAX_ROWS) });
      expect(await refused(w, () => saveImportRows(w.tx, a, { batch_id: id, rows: [row(s, IMPORT_MAX_ROWS + 1, 'EXTRA')] }))).toBe('import_too_many_rows');
      for (const bad of [{ row_number: 0 }, { external_ref: '   ' }, { content_hash: 'nope' }, { external_ref: 'x'.repeat(101) }]) {
        expect(await refused(w, () => saveImportRows(w.tx, a, { batch_id: id, rows: [{ ...row(s, 1, 'B-1'), ...bad } as ImportRowInput] })), JSON.stringify(bad)).toBe('invalid_input');
      }
      expect(await refused(w, () => saveImportRows(w.tx, a, { batch_id: '00000000-0000-4000-8000-000000000003', rows: [] }))).toBe('import_batch_not_found');
      const other = await createImportBatch(w.tx, a, { owner_id: s.agency });
      await moveImportBatch(w.tx, a, { batch_id: other.id, to: 'cancelled' });
      expect(await refused(w, () => saveImportRows(w.tx, a, { batch_id: other.id, rows: [] }))).toBe('import_batch_not_draft');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the commit
// ---------------------------------------------------------------------------------------------------------------------

d('imports: commit', () => {
  it('makes a DRAFT owned by the agency, attributed to the import; submits, bills and queues nothing; a second commit writes nothing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1', { neighborhood: 'Bole Atlas', has_parking: true, area_sqm: 85.5, available_from: '2027-01-15', lat: 9.0123, lng: 38.7654 })]);
      await w.asService();
      const jobsBefore = await count(w, `SELECT 1 FROM job_outbox WHERE kind NOT IN ('listing_media.analyze')`);
      const ordersBefore = await count(w, `SELECT 1 FROM orders`);
      const a = await admin(w, s);
      expect(await refused(w, () => commitImportRow(w.tx, a, '00000000-0000-4000-8000-000000000004'))).toBe('import_row_not_found');
      const rid = await rowIdOf(w, batch, 'A-1');
      const a1 = await admin(w, s);
      expect(await refused(w, () => commitImportRow(w.tx, a1, rid))).toBe('import_batch_not_committing');
      await confirm(w, s, batch);

      const a2 = await admin(w, s);
      const out = await commitImportRow(w.tx, a2, rid);
      expect(out).toMatchObject({ outcome: 'new', repeated: false });
      const l = await listingOf(w, 'a-1', s.agency);
      expect(l).toMatchObject({ status: 'draft', owner_id: s.agency, imported_by_id: s.admin, import_batch_id: batch, external_ref: 'A-1', title: 'Two bedroom apartment in Bole', price: '45000.00' });
      expect(l.owner_id).not.toBe(s.admin);
      await w.asService();
      const meta = await w.one<{ bedrooms: number; has_parking: boolean; area_sqm: string; is_furnished: boolean }>(
        `SELECT bedrooms, has_parking, area_sqm::text AS area_sqm, is_furnished FROM property_metadata WHERE id = $1::uuid`, l.id);
      expect(meta).toEqual({ bedrooms: 2, has_parking: true, area_sqm: '85.50', is_furnished: true });
      const extra = await w.one<{ neighborhood: string; available_from: string; lat: string; show_map: boolean; published_at: Date | null; expires_at: Date | null }>(
        `SELECT neighborhood, available_from::text AS available_from, lat::text AS lat, show_map, published_at, expires_at FROM listings WHERE id = $1::uuid`, l.id);
      expect(extra).toMatchObject({ neighborhood: 'Bole Atlas', available_from: '2027-01-15', lat: '9.0123000', show_map: false, published_at: null, expires_at: null });

      // never submitted, billed, boosted or reviewed
      expect(await count(w, `SELECT 1 FROM entitlements WHERE consumed_by_listing_id = $1::uuid`, l.id)).toBe(0);
      expect(await count(w, `SELECT 1 FROM orders`)).toBe(ordersBefore);
      expect(await count(w, `SELECT 1 FROM job_outbox WHERE kind NOT IN ('listing_media.analyze')`)).toBe(jobsBefore);
      expect(await count(w, `SELECT 1 FROM listing_moderation_checks WHERE listing_id = $1::uuid`, l.id)).toBe(0);

      // idempotent on the row id
      const a3 = await admin(w, s);
      expect(await commitImportRow(w.tx, a3, rid)).toMatchObject({ outcome: 'new', listing_id: l.id, repeated: true });
      expect(await count(w, `SELECT 1 FROM listings WHERE lower(external_ref) = 'a-1'`)).toBe(1);

      // the row, the event trail and the audit row
      const rows = (await listImportRows(w.tx, a3, { batch_id: batch })).items;
      expect(rows[0]).toMatchObject({ outcome: 'new', state: 'committed', listing_id: l.id });
      await w.asService();
      const kinds = (await w.rows<{ kind: string }>(`SELECT kind FROM import_events WHERE batch_id = $1::uuid ORDER BY at, id`, batch)).map((r) => r.kind);
      expect(kinds).toEqual(['batch_created', 'rows_saved', 'batch_committing', 'row_committed']);
      expect(await count(w, `SELECT 1 FROM audit_logs WHERE entity_type = 'import_batch' AND entity_id = $1::uuid AND actor_id = $2::uuid`, batch, s.admin)).toBeGreaterThanOrEqual(2);
    }));

  it('the agency can then submit the draft through the normal workflow: it is an ordinary draft of theirs', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      await confirm(w, s, batch);
      await commitAll(w, s, batch);
      const l = await listingOf(w, 'A-1', s.agency);
      // the owner's own row-security view: they can read and edit it as a draft, and the guard still governs its status
      await w.asUser(s.agency);
      expect(await w.one<{ status: string }>(`SELECT status::text AS status FROM listings WHERE id = $1::uuid`, l.id)).toEqual({ status: 'draft' });
      await w.rows(`UPDATE listings SET title = 'Edited by the agency' WHERE id = $1::uuid`, l.id);
      expect(await refused(w, () => w.rows(`UPDATE listings SET status = 'active' WHERE id = $1::uuid`, l.id))).toMatch(/illegal_transition|permission denied/);
    }));

  it('confirming needs something to commit and no unfinished media; finishing needs every actionable row done', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await admin(w, s);
      const empty = await createImportBatch(w.tx, a, { owner_id: s.agency });
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: empty.id, to: 'committing' }))).toBe('import_nothing_to_commit');
      await saveImportRows(w.tx, a, { batch_id: empty.id, rows: [row(s, 1, 'A-1', { title: undefined })] });
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: empty.id, to: 'committing' }))).toBe('import_nothing_to_commit');

      const batch = await readyBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const m = await declareImportMedia(w.tx, a, { row_id: rid, content_type: 'image/jpeg', file_name: 'a.jpg', size_bytes: 1000 });
      expect(await refused(w, () => confirm(w, s, batch))).toBe('import_media_pending');
      await discardImportMedia(w.tx, a, m.media_id);
      await confirm(w, s, batch);
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' }))).toBe('import_rows_pending');
      expect(await confirm(w, s, batch)).toEqual({ status: 'committing', changed: false }); // a repeat is not an error
      await commitAll(w, s, batch);
      expect(await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' })).toEqual({ status: 'committed', changed: true });
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: batch, to: 'cancelled' }))).toBe('import_batch_not_draft');
      // nothing failed, so there is nothing to retry
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' }))).toBe('import_nothing_to_commit');
    }));

  it('a cancelled batch keeps nothing: its files are discarded and it cannot be confirmed', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const a = await admin(w, s);
      const rid = await rowIdOf(w, batch, 'A-1');
      const m = await declareImportMedia(w.tx, a, { row_id: rid, content_type: 'image/png', file_name: 'a.png', size_bytes: 10 });
      await moveImportBatch(w.tx, a, { batch_id: batch, to: 'cancelled', note: 'wrong agency' });
      await w.asService();
      expect((await w.one<{ state: string }>(`SELECT state::text AS state FROM import_media WHERE id = $1::uuid`, m.media_id)).state).toBe('discarded');
      const a2 = await admin(w, s);
      expect(await refused(w, () => moveImportBatch(w.tx, a2, { batch_id: batch, to: 'committing' }))).toBe('import_batch_not_draft');
      expect(await count(w, `SELECT 1 FROM listings WHERE external_ref = 'A-1'`)).toBe(0);
    }));

  it('a row the data refuses fails with a code and does not stop the others; a failure the caller catches is recorded and retryable', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2')]);
      // the sub-city of row 2 disappears between the dry run and the commit
      await w.asService();
      const gone = await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) SELECT city_id, 'T gone' FROM sub_cities LIMIT 1 RETURNING id`);
      await w.rows(`UPDATE import_rows SET content = jsonb_set(content, '{sub_city_id}', to_jsonb($2::text)) WHERE id = $1::uuid`, await rowIdOf(w, batch, 'A-2'), gone.id);
      await w.rows(`DELETE FROM sub_cities WHERE id = $1::uuid`, gone.id);
      await confirm(w, s, batch);
      const out = await commitAll(w, s, batch);
      expect(out['A-1']).toMatchObject({ outcome: 'new' });
      expect(out['A-2']).toMatchObject({ outcome: 'failed', code: 'invalid_sub_city' });
      const a = await admin(w, s);
      const rows = (await listImportRows(w.tx, a, { batch_id: batch })).items;
      expect(rows.map((r) => [r.external_ref, r.outcome, r.state])).toEqual([['A-1', 'new', 'committed'], ['A-2', 'failed', 'failed']]);
      // finishing is allowed with a failed row, and the batch can go back to committing to retry it
      expect(await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' })).toMatchObject({ status: 'committed' });
      await failImportRow(w.tx, a, { row_id: await rowIdOf(w, batch, 'A-2'), code: 'storage_unavailable', detail: 'timeout' });
      expect(await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committing' })).toMatchObject({ status: 'committing', changed: true });
      // a committed row cannot be failed
      expect(await refused(w, async () => failImportRow(w.tx, a, { row_id: (await listImportRows(w.tx, a, { batch_id: batch })).items[0]!.id, code: 'x_y' }))).toBe('import_row_committed');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// reconciliation: a later sheet
// ---------------------------------------------------------------------------------------------------------------------

d('imports: a later sheet (reconciliation)', () => {
  /** Imports A-1 and A-2 and finishes the batch. Returns the two listings. */
  async function firstImport(w: World, s: Scene) {
    const b1 = await readyBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2', { title: 'Studio in Piassa', price: 12000 })]);
    await confirm(w, s, b1);
    await commitAll(w, s, b1);
    await moveImportBatch(w.tx, await admin(w, s), { batch_id: b1, to: 'committed' });
    return { b1, l1: await listingOf(w, 'A-1', s.agency), l2: await listingOf(w, 'A-2', s.agency) };
  }

  async function secondBatch(w: World, s: Scene, rows: ImportRowInput[]) {
    const a = await admin(w, s);
    const { id } = await createImportBatch(w.tx, a, { owner_id: s.agency, label: 'second' });
    const counts = await saveImportRows(w.tx, a, { batch_id: id, rows });
    return { id, counts };
  }

  it('the same sheet again is all unchanged; a changed row is updated in place, never a second listing; a listing missing from the sheet is left exactly as it was', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { l1, l2 } = await firstImport(w, s);

      const same = await secondBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2', { title: 'Studio in Piassa', price: 12000 })]);
      expect(same.counts.rows).toEqual({ unchanged: 2 });

      // A-1 changes its price; A-2 is not in this sheet at all; A-3 is new
      const next = await secondBatch(w, s, [row(s, 1, 'a-1', { price: 47000 }), row(s, 2, 'A-3')]);
      expect(next.counts.rows).toEqual({ updated: 1, new: 1 });
      await confirm(w, s, next.id);
      const out = await commitAll(w, s, next.id);
      expect(out['a-1']).toMatchObject({ outcome: 'updated', listing_id: l1.id });
      expect((await listingOf(w, 'A-1', s.agency)).price).toBe('47000.00');
      expect(await count(w, `SELECT 1 FROM listings WHERE owner_id = $1::uuid AND external_ref IS NOT NULL`, s.agency)).toBe(3);

      const after2 = await listingOf(w, 'A-2', s.agency);
      expect(after2).toEqual(l2); // untouched: not deactivated, not deleted, not changed
    }));

  it('a sheet only updates the keys it carries: a column the sheet has no key for is left alone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { l1 } = await firstImport(w, s);
      await w.asService();
      await w.rows(`UPDATE listings SET neighborhood = 'Old Airport' WHERE id = $1::uuid`, l1.id); // not through the import
      await w.rows(`UPDATE listings SET updated_at = imported_at WHERE id = $1::uuid`, l1.id); // as if untouched
      const c = content(s, { price: 50000 });
      const next = await secondBatch(w, s, [{ row_number: 1, external_ref: 'A-1', content: c, content_hash: hashOf(c) }]);
      expect(next.counts.rows).toEqual({ updated: 1 });
      await confirm(w, s, next.id);
      await commitAll(w, s, next.id);
      await w.asService();
      expect(await w.one(`SELECT neighborhood, price::text AS price FROM listings WHERE id = $1::uuid`, l1.id)).toEqual({ neighborhood: 'Old Airport', price: '50000.00' });
    }));

  it('a draft the agency edited is review-required and untouched; Admin can apply it (and then it is overwritten) or skip it', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { l1, l2 } = await firstImport(w, s);
      await w.asService();
      await w.rows(`UPDATE listings SET title = 'Agency edited title', updated_at = now() + interval '1 second' WHERE id = $1::uuid`, l1.id);
      await w.rows(`UPDATE property_metadata SET bedrooms = 4, updated_at = now() + interval '1 second' WHERE id = $1::uuid`, l2.id); // an edit to the metadata counts too
      const next = await secondBatch(w, s, [row(s, 1, 'A-1', { price: 47000 }), row(s, 2, 'A-2', { title: 'Studio in Piassa', price: 13000 })]);
      expect(next.counts.rows).toEqual({ review_required: 2 });
      const a = await admin(w, s);
      const rows = (await listImportRows(w.tx, a, { batch_id: next.id })).items;
      expect(rows.map((r) => r.plan_reason)).toEqual(['edited_since_import', 'edited_since_import']);

      expect(await decideImportRow(w.tx, a, { row_id: rows[0]!.id, decision: 'apply', note: 'agency asked for the sheet to win' })).toEqual({ decision: 'apply' });
      expect(await decideImportRow(w.tx, a, { row_id: rows[1]!.id, decision: 'skip' })).toEqual({ decision: 'skip' });
      const counts = (await getImportBatch(w.tx, a, next.id)).counts.rows;
      expect(counts).toEqual({ updated: 1, skipped: 1 });
      // a decided row cannot be decided again
      expect(await refused(w, () => decideImportRow(w.tx, a, { row_id: rows[0]!.id, decision: 'skip' }))).toBe('import_row_not_reviewable');

      await confirm(w, s, next.id);
      const out = await commitAll(w, s, next.id);
      expect(out['A-1']).toMatchObject({ outcome: 'updated' });
      expect(out['A-2']).toMatchObject({ outcome: 'skipped', listing_id: null }); // the skipped one is not committed: nothing happens to it
      expect((await listingOf(w, 'A-1', s.agency)).price).toBe('47000.00');
      expect((await listingOf(w, 'A-2', s.agency)).price).toBe('12000.00');
    }));

  it('a live, in-review, paused or closed listing is review-required and can only be skipped, never overwritten', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const refs = ['L-active', 'L-review', 'L-paused', 'L-archived', 'L-rented', 'L-deleted'];
      const b1 = await readyBatch(w, s, refs.map((r, i) => row(s, i + 1, r)));
      await confirm(w, s, b1);
      await commitAll(w, s, b1);
      await w.asService();
      const status: Record<string, string> = { 'L-active': 'active', 'L-review': 'pending_review', 'L-paused': 'paused', 'L-archived': 'archived', 'L-rented': 'rented' };
      for (const [ref, st] of Object.entries(status)) await forceStatus(w, 'external_ref = $1', st, ref);
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE external_ref = 'L-deleted'`);
      const next = await secondBatch(w, s, refs.map((r, i) => row(s, i + 1, r, { price: 99000 })));
      expect(next.counts.rows).toEqual({ review_required: 6 });
      const a = await admin(w, s);
      const rows = (await listImportRows(w.tx, a, { batch_id: next.id })).items;
      expect(Object.fromEntries(rows.map((r) => [r.external_ref, r.plan_reason]))).toEqual({
        'L-active': 'listing_not_editable', 'L-review': 'listing_not_editable', 'L-paused': 'listing_not_editable',
        'L-archived': 'listing_closed', 'L-rented': 'listing_closed', 'L-deleted': 'listing_closed',
      });
      for (const r of rows) expect(await refused(w, () => decideImportRow(w.tx, a, { row_id: r.id, decision: 'apply' })), r.external_ref).toBe('import_row_cannot_apply');
      for (const r of rows) await decideImportRow(w.tx, a, { row_id: r.id, decision: 'skip' });
      expect((await getImportBatch(w.tx, a, next.id)).counts.rows).toEqual({ skipped: 6 });
      await w.asService();
      expect(await count(w, `SELECT 1 FROM listings WHERE external_ref LIKE 'L-%' AND price = 99000`)).toBe(0);
    }));

  it('the commit checks again under the lock: a listing that appeared or was edited after the dry run is never overwritten', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'N-1'), row(s, 2, 'N-2')]);
      await confirm(w, s, batch);
      // between the dry run and the commit, the agency made listings with these references (or an earlier import did)
      await w.asService();
      await w.rows(
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, external_ref)
         VALUES ('Agency made this', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now(), 'N-1'),
                ('Already live', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'active', now(), 'N-2')`,
        s.sub, s.agency,
      );
      const out = await commitAll(w, s, batch);
      expect(out['N-1']).toMatchObject({ outcome: 'review_required', reason: 'edited_since_import' });
      expect(out['N-2']).toMatchObject({ outcome: 'review_required', reason: 'listing_not_editable' });
      await w.asService();
      expect((await listingOf(w, 'N-1', s.agency)).title).toBe('Agency made this');
      expect((await listingOf(w, 'N-2', s.agency)).title).toBe('Already live');
      const a = await admin(w, s);
      // review-required rows are reported, and the batch can still finish
      expect(await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' })).toMatchObject({ status: 'committed' });
      expect((await getImportBatch(w.tx, a, batch)).counts.rows).toEqual({ review_required: 2 });
    }));

  it('a listing the agency typed itself, with no reference, is never matched; the same reference for another agency is another listing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mine = await w.listing(s.agency, { title: 'Typed by the agency itself', status: 'draft' });
      const other = await agencyAccount(w);
      await w.rows(
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, external_ref)
         VALUES ('The other agency''s', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now(), 'A-1')`, s.sub, other);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1', { title: 'Typed by the agency itself' })]);
      expect((await getImportBatch(w.tx, await admin(w, s), batch)).counts.rows).toEqual({ new: 1 });
      await confirm(w, s, batch);
      await commitAll(w, s, batch);
      await w.asService();
      expect(await count(w, `SELECT 1 FROM listings WHERE lower(external_ref) = 'a-1'`)).toBe(2);
      expect((await w.one<{ external_ref: string | null }>(`SELECT external_ref FROM listings WHERE id = $1::uuid`, mine)).external_ref).toBeNull();
    }));

  it('one listing per (owner, reference) is a unique index, so even a bypassed door cannot make a second', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const ins = (ref: string) =>
        w.rows(
          `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at, external_ref)
           VALUES ('x', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now(), $3)`, s.sub, s.agency, ref);
      await ins('U-1');
      expect(await refused(w, () => ins('u-1'))).toMatch(/listings_owner_external_ref_key|duplicate key/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// media
// ---------------------------------------------------------------------------------------------------------------------

d('imports: media', () => {
  const photo = (n: number) => ({ content_type: 'image/jpeg' as const, file_name: `p${n}.jpg`, size_bytes: 200_000 });
  const facts = (n: number) => ({ sha256: sha(`photo-${n}`), size_bytes: 200_000, phash: n.toString(16).padStart(16, '0'), width: 1600, height: 1200, is_blank: false });

  async function verified(w: World, s: Scene, row_id: string, n: number, over: { cover?: boolean; position?: number } = {}) {
    const a = await admin(w, s);
    const m = await declareImportMedia(w.tx, a, { ...photo(n), row_id, is_cover: over.cover, position: over.position });
    await markImportMediaUploaded(w.tx, a, { media_id: m.media_id, size_bytes: 200_000 });
    await recordImportMediaVerification(w.tx, a, { media_id: m.media_id, ...facts(n) });
    return m.media_id;
  }

  it('declare: the key is private, per batch and never holds the file name; the same file is the same row; the limits and types are enforced', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const a = await admin(w, s);
      const m = await declareImportMedia(w.tx, a, { ...photo(1), row_id: rid, file_name: '../../etc/passwd me.jpg' });
      expect(m.staging_key).toBe(stagingKey(batch, m.media_id, 'jpg'));
      expect(m.staging_key.startsWith(`imports/${batch}/`)).toBe(true);
      expect(m.staging_key).not.toContain('passwd');
      expect(m).toMatchObject({ state: 'declared', existing: false });
      // a resumed pick: the same name and size gives the row back
      const again = await declareImportMedia(w.tx, a, { ...photo(1), row_id: rid, file_name: '../../ETC/passwd me.jpg' });
      expect(again).toMatchObject({ media_id: m.media_id, staging_key: m.staging_key, existing: true });
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(1), row_id: rid, file_name: '../../etc/passwd me.jpg', size_bytes: 5 }))).toBe('import_media_name_taken');

      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(2), row_id: rid, content_type: 'image/gif' as never }))).toBe('unsupported_media_type');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(3), row_id: rid, content_type: 'application/pdf' as never }))).toBe('unsupported_media_type');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(4), row_id: rid, size_bytes: IMPORT_MAX_PHOTO_BYTES + 1 }))).toBe('file_too_large');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(5), row_id: rid, size_bytes: 0 }))).toBe('invalid_input');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(6), row_id: rid, file_name: '  ' }))).toBe('invalid_input');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { row_id: rid, content_type: 'video/mp4', file_name: 'v.mp4', size_bytes: IMPORT_MAX_VIDEO_BYTES + 1 }))).toBe('file_too_large');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { row_id: rid, content_type: 'video/mp4', file_name: 'v.mp4', size_bytes: 10, is_cover: true }))).toBe('invalid_input');
      await declareImportMedia(w.tx, a, { row_id: rid, content_type: 'video/mp4', file_name: 'v.mp4', size_bytes: 10 });
      expect(await refused(w, () => declareImportMedia(w.tx, a, { row_id: rid, content_type: 'video/webm', file_name: 'v2.webm', size_bytes: 10 }))).toBe('too_many_videos');
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(7), row_id: '00000000-0000-4000-8000-000000000005' }))).toBe('import_row_not_found');
    }));

  it('at most 20 photos for a row, and a discarded one makes room', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const a = await admin(w, s);
      const ids: string[] = [];
      for (let i = 0; i < IMPORT_MAX_PHOTOS; i++) ids.push((await declareImportMedia(w.tx, a, { ...photo(i), row_id: rid })).media_id);
      expect(await refused(w, () => declareImportMedia(w.tx, a, { ...photo(99), row_id: rid }))).toBe('too_many_photos');
      await discardImportMedia(w.tx, a, ids[0]!);
      await discardImportMedia(w.tx, a, ids[0]!); // a repeat is not an error
      expect((await declareImportMedia(w.tx, a, { ...photo(99), row_id: rid })).state).toBe('declared');
    }));

  it('upload and verification: sizes come from the bucket, a bad file is rejected with a code, the same bytes twice in a row are rejected, a wrong state is refused', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const a = await admin(w, s);
      const m1 = await declareImportMedia(w.tx, a, { ...photo(1), row_id: rid });
      expect(await refused(w, () => recordImportMediaVerification(w.tx, a, { media_id: m1.media_id, ...facts(1) }))).toBe('import_media_wrong_state'); // not uploaded yet
      await setImportMediaUploadId(w.tx, a, { media_id: m1.media_id, upload_id: 'mp-upload-1' });
      expect(await markImportMediaUploaded(w.tx, a, { media_id: m1.media_id, size_bytes: 123_456 })).toBe('uploaded');
      expect(await markImportMediaUploaded(w.tx, a, { media_id: m1.media_id, size_bytes: 123_456 })).toBe('uploaded'); // a repeat
      expect(await refused(w, () => setImportMediaUploadId(w.tx, a, { media_id: m1.media_id, upload_id: 'late' }))).toBe('import_media_wrong_state');
      expect(await recordImportMediaVerification(w.tx, a, { media_id: m1.media_id, ...facts(1), size_bytes: 123_456 })).toBe('verified');
      expect(await recordImportMediaVerification(w.tx, a, { media_id: m1.media_id, ...facts(1), size_bytes: 123_456 })).toBe('verified');

      // what the bucket holds is over the limit although the browser said otherwise
      const m2 = await declareImportMedia(w.tx, a, { ...photo(2), row_id: rid });
      expect(await markImportMediaUploaded(w.tx, a, { media_id: m2.media_id, size_bytes: IMPORT_MAX_PHOTO_BYTES + 1 })).toBe('rejected');
      // the server could not decode it
      const m3 = await declareImportMedia(w.tx, a, { ...photo(3), row_id: rid });
      await markImportMediaUploaded(w.tx, a, { media_id: m3.media_id, size_bytes: 10 });
      expect(await recordImportMediaVerification(w.tx, a, { media_id: m3.media_id, sha256: sha('x'), size_bytes: 10, error: 'not_an_image' })).toBe('rejected');
      // the same bytes under another name
      const m4 = await declareImportMedia(w.tx, a, { ...photo(4), row_id: rid });
      await markImportMediaUploaded(w.tx, a, { media_id: m4.media_id, size_bytes: 123_456 });
      expect(await recordImportMediaVerification(w.tx, a, { media_id: m4.media_id, ...facts(1), size_bytes: 123_456 })).toBe('rejected');
      // an image needs its facts
      const m5 = await declareImportMedia(w.tx, a, { ...photo(5), row_id: rid });
      await markImportMediaUploaded(w.tx, a, { media_id: m5.media_id, size_bytes: 10 });
      expect(await refused(w, () => recordImportMediaVerification(w.tx, a, { media_id: m5.media_id, sha256: sha('y'), size_bytes: 10 }))).toBe('invalid_input');
      // a video whose container is not its extension
      const v = await declareImportMedia(w.tx, a, { row_id: rid, content_type: 'video/mp4', file_name: 'v.mp4', size_bytes: 1000 });
      await markImportMediaUploaded(w.tx, a, { media_id: v.media_id, size_bytes: 1000 });
      expect(await recordImportMediaVerification(w.tx, a, { media_id: v.media_id, sha256: sha('v'), size_bytes: 1000, container: 'webm' })).toBe('rejected');

      const detail = (await listImportRows(w.tx, a, { batch_id: batch })).items[0]!;
      const codes = Object.fromEntries(detail.media.map((m) => [m.file_name, [m.state, m.error_code]]));
      expect(codes).toMatchObject({
        'p1.jpg': ['verified', null], 'p2.jpg': ['rejected', 'file_too_large'], 'p3.jpg': ['rejected', 'not_an_image'], 'p4.jpg': ['rejected', 'duplicate_media'],
        'v.mp4': ['rejected', 'video_container_mismatch'],
      });
      // a rejected file blocks the confirmation until it is discarded; a rejected file can be discarded
      expect(await refused(w, () => confirm(w, s, batch))).toBe('import_media_pending');
      for (const bad of ['p2.jpg', 'p3.jpg', 'p4.jpg', 'v.mp4', 'p5.jpg']) {
        await discardImportMedia(w.tx, a, detail.media.find((m) => m.file_name === bad)!.id);
      }
      await confirm(w, s, batch);
    }));

  it('attach: after the commit, once, as the listing\'s photo with its hashes; the cover wins; a retry attaches nothing twice', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const m1 = await verified(w, s, rid, 1);
      const m2 = await verified(w, s, rid, 2, { cover: true });
      const m3 = await verified(w, s, rid, 3);
      await confirm(w, s, batch);
      const a = await admin(w, s);
      // not before the row has its listing
      expect(await refused(w, () => attachImportMedia(w.tx, a, m1))).toBe('import_row_not_committed');
      expect(await refused(w, () => getImportMediaFinalKey(w.tx, a, m1))).toBe('import_row_not_committed');
      await commitAll(w, s, batch);
      const l = await listingOf(w, 'A-1', s.agency);

      const key1 = await getImportMediaFinalKey(w.tx, a, m1);
      expect(key1).toBe(finalKey('image', l.id, m1, 'jpg'));
      expect(key1).toBe(`listings/${l.id}/${m1}.jpg`);
      const lm1 = (await attachImportMedia(w.tx, a, m1)).listing_media_id;
      expect((await attachImportMedia(w.tx, a, m1)).listing_media_id).toBe(lm1); // idempotent
      await attachImportMedia(w.tx, a, m2);
      await attachImportMedia(w.tx, a, m3);

      await w.asService();
      const media = await w.rows<{ storage_url: string; is_primary: boolean; sort_order: number; content_sha256: string; import_media_id: string; analyzed_at: Date | null; phash: string; uploaded_by_id: string; media_type: string; provider: string; status: string }>(
        `SELECT storage_url, is_primary, sort_order, content_sha256, import_media_id, analyzed_at, phash, uploaded_by_id, media_type::text AS media_type, provider::text AS provider, status::text AS status
           FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, l.id);
      expect(media).toHaveLength(3);
      expect(media.filter((m) => m.is_primary).map((m) => m.import_media_id)).toEqual([m2]); // the cover, not the first
      expect(media[0]).toMatchObject({ storage_url: key1, content_sha256: sha('photo-1'), media_type: 'image', provider: 'r2', status: 'ready', uploaded_by_id: s.admin });
      expect(media.every((m) => m.analyzed_at !== null && m.phash !== null)).toBe(true); // verified at staging: the analyze job has nothing left to do
      expect(await count(w, `SELECT 1 FROM import_media WHERE batch_id = $1::uuid AND state = 'attached' AND listing_media_id IS NOT NULL AND final_key IS NOT NULL`, batch)).toBe(3);
      // the analyze job is queued by the trigger as for any photo; it finds analyzed_at and returns
      expect(await count(w, `SELECT 1 FROM job_outbox WHERE kind = 'listing_media.analyze' AND payload ->> 'listing_id' = $1`, l.id)).toBe(3);
      // the same bytes can never be a second photo of one listing, whatever door brought them
      expect(
        await refused(w, () => w.rows(
          `INSERT INTO listing_media (listing_id, storage_url, upload_source, uploaded_by_id, content_sha256) VALUES ($1::uuid, 'listings/x/y.jpg', 'owner_upload', $2::uuid, $3)`, l.id, s.admin, sha('photo-1'))),
      ).toMatch(/listing_media_listing_sha256_key|duplicate key/);
      // one staged file, one listing photo
      expect(
        await refused(w, () => w.rows(
          `INSERT INTO listing_media (listing_id, storage_url, upload_source, uploaded_by_id, import_media_id) VALUES ($1::uuid, 'listings/x/z.jpg', 'owner_upload', $2::uuid, $3::uuid)`, l.id, s.admin, m1)),
      ).toMatch(/listing_media_import_media_id_key|duplicate key/);

      await moveImportBatch(w.tx, await admin(w, s), { batch_id: batch, to: 'committed' });
    }));

  it('the 20-photo limit is enforced in SQL at attach, whatever the listing already holds', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const m = await verified(w, s, rid, 1);
      await confirm(w, s, batch);
      await commitAll(w, s, batch);
      const l = await listingOf(w, 'A-1', s.agency);
      await w.asService();
      for (let i = 0; i < MAX_PHOTOS; i++) await w.photo(l.id, s.agency, i);
      const a = await admin(w, s);
      expect(await refused(w, () => attachImportMedia(w.tx, a, m))).toBe('too_many_photos');
      expect(await count(w, `SELECT 1 FROM listing_media WHERE listing_id = $1::uuid`, l.id)).toBe(MAX_PHOTOS);
    }));

  it('a video attaches to a draft (the review trigger only holds a live listing\'s), once; a listing that is no longer an editable draft takes nothing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2')]);
      const a = await admin(w, s);
      const vid = async (ref: string, name: string) => {
        const r = await rowIdOf(w, batch, ref);
        const v = await declareImportMedia(w.tx, a, { row_id: r, content_type: 'video/mp4', file_name: name, size_bytes: 1_000_000 });
        await markImportMediaUploaded(w.tx, a, { media_id: v.media_id, size_bytes: 1_000_000 });
        await recordImportMediaVerification(w.tx, a, { media_id: v.media_id, sha256: sha(name), size_bytes: 1_000_000, container: 'mp4' });
        return v.media_id;
      };
      const v1 = await vid('A-1', 'tour1.mp4');
      const v2 = await vid('A-2', 'tour2.mp4');
      await confirm(w, s, batch);
      await commitAll(w, s, batch);
      const l1 = await listingOf(w, 'A-1', s.agency);
      const l2 = await listingOf(w, 'A-2', s.agency);
      const a2 = await admin(w, s);
      await attachImportMedia(w.tx, a2, v1);
      await w.asService();
      expect(await w.one(`SELECT storage_url, sort_order, media_type::text AS media_type, is_primary FROM listing_media WHERE listing_id = $1::uuid`, l1.id))
        .toEqual({ storage_url: `videos/${l1.id}/${v1}.mp4`, sort_order: -1, media_type: 'video', is_primary: false });
      // the agency submitted A-2 and it is now live: no media is added to it by an import
      await forceStatus(w, 'id = $1::uuid', 'active', l2.id);
      const a3 = await admin(w, s);
      expect(await refused(w, () => attachImportMedia(w.tx, a3, v2))).toBe('listing_not_editable');
      expect(await count(w, `SELECT 1 FROM listing_media WHERE listing_id = $1::uuid`, l2.id)).toBe(0);
    }));

  it('finishing the batch waits for the files still to attach', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const m = await verified(w, s, rid, 1);
      await confirm(w, s, batch);
      await commitAll(w, s, batch);
      const a = await admin(w, s);
      expect(await refused(w, () => moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' }))).toBe('import_media_pending');
      await attachImportMedia(w.tx, a, m);
      expect((await moveImportBatch(w.tx, a, { batch_id: batch, to: 'committed' })).status).toBe('committed');
      // an attached file is a listing's photo: it is not discarded from here
      expect(await refused(w, () => discardImportMedia(w.tx, a, m))).toBe('import_media_attached');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// rollback
// ---------------------------------------------------------------------------------------------------------------------

d('imports: rollback', () => {
  it('archives only the untouched drafts this batch created and frees their references; every other listing stays as it is', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const refs = ['R-draft', 'R-edited', 'R-live', 'R-meta'];
      const b1 = await readyBatch(w, s, refs.map((r, i) => row(s, i + 1, r)));
      await confirm(w, s, b1);
      await commitAll(w, s, b1);
      const a = await admin(w, s);
      expect(await refused(w, () => rollbackImportBatch(w.tx, a, { batch_id: b1 }))).toBe('import_batch_not_committed');
      await moveImportBatch(w.tx, a, { batch_id: b1, to: 'committed' });
      await w.asService();
      await w.rows(`UPDATE listings SET title = 'The agency edited this', updated_at = now() + interval '1 second' WHERE external_ref = 'R-edited'`);
      await forceStatus(w, `external_ref = 'R-live'`, 'active');
      await w.rows(`UPDATE property_metadata SET bedrooms = 9, updated_at = now() + interval '1 second' WHERE id = (SELECT id FROM listings WHERE external_ref = 'R-meta')`);

      const a2 = await admin(w, s);
      const summary = await rollbackImportBatch(w.tx, a2, { batch_id: b1, note: 'wrong sheet' });
      expect(summary).toEqual({ archived: 1, kept_not_draft: 1, kept_edited: 2 });
      expect((await rollbackImportBatch(w.tx, a2, { batch_id: b1 }))).toEqual(summary); // a repeat returns the same
      await w.asService();
      const statuses = await w.rows<{ title: string; status: string; ref: string | null }>(`SELECT title, status::text AS status, external_ref AS ref FROM listings WHERE owner_id = $1::uuid ORDER BY external_ref NULLS FIRST`, s.agency);
      expect(statuses.filter((r) => r.status === 'archived')).toHaveLength(1);
      expect(statuses.find((r) => r.status === 'archived')!.ref).toBeNull(); // the reference is free again
      expect(statuses.find((r) => r.ref === 'R-edited')).toMatchObject({ title: 'The agency edited this', status: 'draft' });
      expect(statuses.find((r) => r.ref === 'R-live')).toMatchObject({ status: 'active' });

      // a corrected re-import of the released reference makes a fresh draft, not a review-required row
      const a3 = await admin(w, s);
      const again = await createImportBatch(w.tx, a3, { owner_id: s.agency });
      const counts = await saveImportRows(w.tx, a3, { batch_id: again.id, rows: [row(s, 1, 'R-draft')] });
      expect(counts.rows).toEqual({ new: 1 });
      const detail = await getImportBatch(w.tx, a3, b1);
      expect(detail).toMatchObject({ status: 'rolled_back', rollback_summary: summary, note: 'wrong sheet' });
      expect(await refused(w, () => moveImportBatch(w.tx, a3, { batch_id: b1, to: 'committing' }))).toBe('import_batch_not_draft');
    }));

  it('a listing the batch only UPDATED is never touched by its rollback', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const b1 = await readyBatch(w, s, [row(s, 1, 'U-1')]);
      await confirm(w, s, b1);
      await commitAll(w, s, b1);
      const a = await admin(w, s);
      await moveImportBatch(w.tx, a, { batch_id: b1, to: 'committed' });
      const { id: b2 } = await createImportBatch(w.tx, a, { owner_id: s.agency });
      await saveImportRows(w.tx, a, { batch_id: b2, rows: [row(s, 1, 'U-1', { price: 46000 })] });
      await confirm(w, s, b2);
      await commitAll(w, s, b2);
      await moveImportBatch(w.tx, a, { batch_id: b2, to: 'committed' });
      expect(await rollbackImportBatch(w.tx, a, { batch_id: b2 })).toEqual({ archived: 0, kept_not_draft: 0, kept_edited: 0 });
      const l = await listingOf(w, 'U-1', s.agency);
      expect(l).toMatchObject({ status: 'draft', price: '46000.00', import_batch_id: b2 });
      // and the first batch can no longer undo it: a later batch wrote it since
      expect(await rollbackImportBatch(w.tx, a, { batch_id: b1 })).toEqual({ archived: 0, kept_not_draft: 0, kept_edited: 1 });
      expect((await listingOf(w, 'U-1', s.agency)).status).toBe('draft');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the reads
// ---------------------------------------------------------------------------------------------------------------------

d('imports: reads', () => {
  it('the batch list filters by owner and status and counts rows by outcome; rows page by outcome', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const other = await (async () => { await w.asService(); return agencyAccount(w); })();
      const b1 = await readyBatch(w, s, [row(s, 1, 'A-1'), row(s, 2, 'A-2', { title: undefined }), row(s, 3, 'a-1')]);
      const a = await admin(w, s);
      const { id: b2 } = await createImportBatch(w.tx, a, { owner_id: other, label: 'other agency' });
      await moveImportBatch(w.tx, a, { batch_id: b2, to: 'cancelled' });

      const all = await listImportBatches(w.tx, a);
      expect(all.total).toBe(2);
      expect(all.items.map((i) => i.id)).toEqual([b2, b1]); // newest first
      expect(all.items[1]).toMatchObject({ owner_id: s.agency, business_name: 'T Realty', status: 'draft', counts: { rows: { new: 1, failed: 1, skipped: 1 } } });
      expect((await listImportBatches(w.tx, a, { owner_id: other })).items.map((i) => i.id)).toEqual([b2]);
      expect((await listImportBatches(w.tx, a, { status: 'draft' })).items.map((i) => i.id)).toEqual([b1]);
      expect((await listImportBatches(w.tx, a, { limit: 1, offset: 1 })).items.map((i) => i.id)).toEqual([b1]);

      expect((await listImportRows(w.tx, a, { batch_id: b1, outcome: 'failed' })).items.map((r) => r.external_ref)).toEqual(['A-2']);
      expect((await listImportRows(w.tx, a, { batch_id: b1, outcome: 'skipped' })).items.map((r) => r.external_ref)).toEqual(['a-1']);
      const page = await listImportRows(w.tx, a, { batch_id: b1, limit: 2 });
      expect(page.total).toBe(3);
      expect(page.items).toHaveLength(2);
      expect(await refused(w, () => getImportBatch(w.tx, a, '00000000-0000-4000-8000-000000000006'))).toBe('import_batch_not_found');
      expect(await refused(w, () => listImportRows(w.tx, a, { batch_id: b1, outcome: 'bogus' as never }))).toBe('invalid_input');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the numbers and the vocabulary agree with the database
// ---------------------------------------------------------------------------------------------------------------------

d('imports: constants', () => {
  it('rules.ts holds the numbers of _import_limits(), and they are the listing wizard\'s own', () =>
    inWorld(async (w) => {
      const lim = await w.one<{ l: { max_rows: number; max_photos: number; max_photo_bytes: number; max_video_bytes: number } }>(`SELECT public._import_limits() AS l`);
      expect(lim.l).toEqual({ max_rows: IMPORT_MAX_ROWS, max_photos: IMPORT_MAX_PHOTOS, max_photo_bytes: IMPORT_MAX_PHOTO_BYTES, max_video_bytes: IMPORT_MAX_VIDEO_BYTES });
      expect(IMPORT_MAX_PHOTOS).toBe(MAX_PHOTOS);
      expect(IMPORT_MAX_PHOTO_BYTES).toBe(MAX_PHOTO_BYTES);
      expect(IMPORT_MAX_VIDEO_BYTES).toBe(MAX_VIDEO_BYTES);
    }));

  it('the enums, the media types and the key shapes match SQL', () =>
    inWorld(async (w) => {
      const labels = async (t: string) => (await w.rows<{ l: string }>(`SELECT enumlabel AS l FROM pg_enum e JOIN pg_type p ON p.oid = e.enumtypid WHERE p.typname = $1 ORDER BY enumsortorder`, t)).map((r) => r.l);
      expect(await labels('ImportBatchStatus')).toEqual([...IMPORT_BATCH_STATUSES]);
      expect(await labels('ImportRowState')).toEqual([...IMPORT_ROW_STATES]);
      expect(await labels('ImportMediaState')).toEqual([...IMPORT_MEDIA_STATES]);
      expect(await labels('ImportRowPlan')).toEqual(['new', 'updated', 'unchanged', 'skipped', 'review_required']);
      const s = await scene(w);
      const batch = await readyBatch(w, s, [row(s, 1, 'A-1')]);
      const rid = await rowIdOf(w, batch, 'A-1');
      const a = await admin(w, s);
      for (const [type, spec] of Object.entries(IMPORT_MEDIA_TYPES)) {
        const m = await declareImportMedia(w.tx, a, { row_id: rid, content_type: type as keyof typeof IMPORT_MEDIA_TYPES, file_name: `f.${spec.ext}`, size_bytes: 10 });
        expect(m.staging_key).toBe(stagingKey(batch, m.media_id, spec.ext));
        await discardImportMedia(w.tx, a, m.media_id);
      }
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the status guards
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('import status guards (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let owner: string;
  let admin: string;
  let sub: string;
  let batchSeq = 0;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    // no application role writes these tables (service_role has SELECT only), so the fixtures are written as the connecting superuser
    await tx.query('SET LOCAL ROLE NONE');
    await keep(tx, async () => {
      admin = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T import admin', 'admin') RETURNING id`);
      owner = await idOf(tx, `INSERT INTO profiles (id, full_name, role, account_type) VALUES (gen_random_uuid(), 'T import agency', 'user', 'agency') RETURNING id`);
      const city = await idOf(tx, `INSERT INTO cities (name) VALUES ('T import city ' || gen_random_uuid()) RETURNING id`);
      sub = await idOf(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T') RETURNING id`, [city]);
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  const batchIn = (status: string) =>
    idOf(tx, `INSERT INTO import_batches (owner_id, created_by, status) VALUES ($1::uuid, $2::uuid, $3::"ImportBatchStatus") RETURNING id`, [owner, admin, status]);
  const rowIn = async (state: string, to = '') => {
    const b = await batchIn('draft');
    const plan = state === 'committed' || to === 'committed' ? 'new' : null;
    return idOf(
      tx,
      `INSERT INTO import_rows (batch_id, row_number, external_ref, content, content_hash, state, plan, error_code)
       VALUES ($1::uuid, 1, $2, '{}'::jsonb, $3, $4::"ImportRowState", $5::"ImportRowPlan", CASE WHEN $4 = 'failed' OR $6 = 'failed' THEN 'x' END) RETURNING id`,
      [b, `G-${batchSeq++}`, 'a'.repeat(64), state, plan, to],
    );
  };
  // a row already in `from`, carrying whatever the CHECKs of the state it is going to need (a verified file has its hash, a rejected one a code)
  const mediaIn = async (state: string, to = '') => {
    const r = await rowIn('staged');
    const { rows } = await tx.query<{ batch_id: string }>(`SELECT batch_id FROM import_rows WHERE id = $1::uuid`, [r]);
    const mid = (await tx.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const withFacts = ['verified', 'attached'].includes(state) || ['verified', 'attached'].includes(to);
    return idOf(
      tx,
      `INSERT INTO import_media (id, batch_id, row_id, kind, file_name, ext, content_type, staging_key, declared_bytes, state, sha256, size_bytes, checked_at, error_code)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'image', 'f.jpg', 'jpg', 'image/jpeg', 'imports/' || $2::text || '/' || $1::text || '.jpg', 10, $4::"ImportMediaState",
               CASE WHEN $5 THEN $6 END, CASE WHEN $5 THEN 10 END, CASE WHEN $5 THEN now() END, CASE WHEN $4 = 'rejected' OR $7 = 'rejected' THEN 'x' END) RETURNING id`,
      [mid, rows[0]!.batch_id, r, state, withFacts, 'b'.repeat(64), to],
    );
  };

  it.each(IMPORT_BATCH_EDGES.map((e) => [...e] as [string, string]))('import_batches: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'import_batches', from, to, batchIn);
  });
  it.each(IMPORT_ROW_EDGES.map((e) => [...e] as [string, string]))('import_rows: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'import_rows', from, to, (f) => rowIn(f, to));
  });
  it.each(IMPORT_MEDIA_EDGES.map((e) => [...e] as [string, string]))('import_media: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'import_media', from, to, (f) => mediaIn(f, to));
  });

  it('the three graphs are exactly the code\'s, in enforce mode; terminal states have no way out; a bare status write is refused', async () => {
    const graph = async (entity: string) => (await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = $1 ORDER BY 1, 2`, [entity])).rows;
    const sorted = (edges: ReadonlyArray<readonly [string, string]>) => [...edges].map((e) => [...e]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
    for (const [entity, edges, terminal, all] of [
      ['import_batch', IMPORT_BATCH_EDGES, IMPORT_BATCH_TERMINAL, IMPORT_BATCH_STATUSES],
      ['import_row', IMPORT_ROW_EDGES, [], IMPORT_ROW_STATES],
      ['import_media', IMPORT_MEDIA_EDGES, IMPORT_MEDIA_TERMINAL, IMPORT_MEDIA_STATES],
    ] as const) {
      const rows = await graph(entity);
      expect(rows.map((r) => [r.f, r.t]), entity).toEqual(sorted(edges));
      for (const t of terminal) expect(rows.some((r) => r.f === t), `${entity}: ${t} is terminal`).toBe(false);
      expect(new Set(rows.flatMap((r) => [r.f, r.t])), entity).toEqual(new Set(all));
      const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = $1`, [entity]);
      expect(mode, entity).toEqual([{ mode: 'enforce' }]);
    }
    const b = await batchIn('draft');
    await tx.query('SAVEPOINT bare');
    await expect(tx.query(`UPDATE import_batches SET status = 'committing' WHERE id = $1::uuid`, [b])).rejects.toThrow(/illegal_transition/);
    await tx.query('ROLLBACK TO SAVEPOINT bare');
  });

  it('a committed row must have a plan that was written, and a failed row a code', async () => {
    const b = await batchIn('draft');
    await tx.query('SAVEPOINT chk');
    await expect(
      tx.query(`INSERT INTO import_rows (batch_id, row_number, external_ref, content, content_hash, state) VALUES ($1::uuid, 1, 'C-1', '{}', $2, 'committed')`, [b, 'a'.repeat(64)]),
    ).rejects.toThrow(/import_rows_committed_listing/);
    await tx.query('ROLLBACK TO SAVEPOINT chk');
    await tx.query('SAVEPOINT chk2');
    await expect(
      tx.query(`INSERT INTO import_rows (batch_id, row_number, external_ref, content, content_hash, state) VALUES ($1::uuid, 1, 'C-2', '{}', $2, 'failed')`, [b, 'a'.repeat(64)]),
    ).rejects.toThrow(/import_rows_failed_code/);
    await tx.query('ROLLBACK TO SAVEPOINT chk2');
    void sub;
  });
});
