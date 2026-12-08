/**
 * A rolled-back, role-switching harness for the module service tests (`*.db.test.ts`).
 *
 * Needs `DATABASE_URL` (a database built from the Prisma baseline plus the S3.1 migration). Everything runs inside ONE Prisma
 * interactive transaction that is always rolled back, so a run leaves no row behind. The session starts as `service_role`
 * (the client's startup role); fixtures are built in that role, and `asUser` then does exactly what `withUser` does in a
 * request: `SET LOCAL ROLE authenticated` and `request.jwt.claims`, so row security, column grants and `auth.uid()` all apply
 * to the service under test.
 */

import { prisma } from '@Gezalink/database';

import { loadSessionActor } from '../core/actor';
import type { Actor } from '../core/permissions';
import type { Tx } from '../core/tx';

export const hasDatabase = Boolean(process.env.DATABASE_URL);

class Rollback extends Error {}

let savepoints = 0;

export class World {
  constructor(readonly tx: Tx) {}

  /**
   * Back to a privileged role, for fixtures and for reading what the user under test cannot. Since S7.1 that is the connecting superuser
   * (`ROLE NONE`), not `service_role`: the money tables keep no UPDATE / DELETE grant for any application role, and a fixture that moves
   * an order's or a boost's clock needs one. Row security is bypassed either way; a test about `service_role` itself sets it explicitly.
   */
  async asService(): Promise<void> {
    await this.tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
    await this.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
  }

  /** The request of `profileId`: the `authenticated` role with that `sub`, and the actor `current_actor()` reports. */
  async asUser(profileId: string): Promise<Actor> {
    await this.tx.$executeRawUnsafe(`SET LOCAL ROLE authenticated`);
    await this.tx.$queryRawUnsafe(
      `SELECT set_config('request.jwt.claims', $1, true)`,
      JSON.stringify({ sub: profileId, role: 'authenticated' }),
    );
    const actor = await loadSessionActor(this.tx);
    if (!actor) throw new Error(`no profile ${profileId}`);
    return actor;
  }

  /** `fn` in a savepoint that is always rolled back; the error it threw, or `null`. Use it for refusals. */
  async refusal(fn: () => Promise<unknown>): Promise<string | null> {
    const sp = `sp_${++savepoints}`;
    await this.tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
    try {
      await fn();
      return null;
    } catch (e) {
      return codeOf(e);
    } finally {
      await this.tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    }
  }

  async rows<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.tx.$queryRawUnsafe<T[]>(sql, ...params);
  }

  async one<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T> {
    const rows = await this.rows<T>(sql, ...params);
    if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`);
    return rows[0]!;
  }

  // ----- fixtures (call as service_role) -----------------------------------------------------------------------------------

  async profile(role: 'user' | 'moderator' | 'admin' | 'finance' = 'user', opts: { status?: string; name?: string } = {}): Promise<string> {
    const r = await this.one<{ id: string }>(
      `INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), $1, $2::"UserRole", $3::"ProfileStatus") RETURNING id`,
      opts.name ?? `T ${role}`, role, opts.status ?? 'active',
    );
    return r.id;
  }

  /** A lister whose phone is verified (the submit gate). */
  async lister(opts: { phone?: boolean; status?: string } = {}): Promise<string> {
    const id = await this.profile('user', { status: opts.status });
    if (opts.phone !== false) {
      await this.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'phone', 'approved')`, id);
    }
    return id;
  }

  private subCityId?: string;
  async subCity(): Promise<string> {
    if (!this.subCityId) {
      const c = await this.one<{ id: string }>(`INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
      const s = await this.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T Sub') RETURNING id`, c.id);
      this.subCityId = s.id;
    }
    return this.subCityId;
  }

  /** A listing straight in `status` (an INSERT does not fire the status guard). */
  async listing(
    owner: string,
    opts: {
      status?: string; price?: number; purpose?: string; type?: string; description?: string | null; title?: string;
      photos?: number; expiresAt?: string | null; publishedAt?: boolean; reviewed?: boolean;
    } = {},
  ): Promise<string> {
    const sub = await this.subCity();
    const status = opts.status ?? 'draft';
    const live = ['active', 'paused', 'under_offer', 'expired', 'rented', 'sold'].includes(status);
    const r = await this.one<{ id: string }>(
      `INSERT INTO listings (title, description, price, property_type, purpose, sub_city_id, owner_id, status, updated_at,
                             published_at, ranked_at, expires_at)
       VALUES ($1, $2, $3, $4::"PropertyType", $5::"ListingPurpose", $6::uuid, $7::uuid, $8::"ListingStatus", now(),
               CASE WHEN $9 THEN now() END, CASE WHEN $9 THEN now() END, $10::timestamptz)
       RETURNING id`,
      opts.title ?? 'A two bedroom apartment in Bole',
      opts.description === undefined ? 'd'.repeat(100) : opts.description,
      opts.price ?? 100000,
      opts.type ?? 'apartment',
      opts.purpose ?? 'rent',
      sub,
      owner,
      status,
      opts.publishedAt ?? live,
      opts.expiresAt === undefined ? (live ? new Date(Date.now() + 20 * 86_400_000).toISOString() : null) : opts.expiresAt,
    );
    await this.rows(`INSERT INTO property_metadata (id) VALUES ($1::uuid)`, r.id);
    for (let i = 0; i < (opts.photos ?? 0); i++) await this.photo(r.id, owner, i);
    if (opts.reviewed ?? live) {
      await this.rows(`UPDATE listings l SET reviewed_hash = public._listing_content_hash(l) WHERE l.id = $1::uuid`, r.id);
    }
    return r.id;
  }

  async photo(listingId: string, uploader: string, index = 0): Promise<string> {
    const r = await this.one<{ id: string }>(
      `INSERT INTO listing_media (listing_id, storage_url, watermark_status, upload_source, is_primary, sort_order, uploaded_by_id, media_type, provider, status)
       VALUES ($1::uuid, $2, 'applied', 'owner_upload', $3, $4, $5::uuid, 'image', 'r2', 'ready') RETURNING id`,
      listingId, `listings/${listingId}/${crypto.randomUUID()}.webp`, index === 0, index, uploader,
    );
    return r.id;
  }
}

/** The bare code of a thrown error: a `DomainError` or `PermissionDeniedError` code, or the Postgres message. */
export function codeOf(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { code?: unknown; reason?: unknown; message?: unknown; meta?: { message?: unknown } };
    if (typeof err.reason === 'string' && (err.reason === 'forbidden' || err.reason === 'account_suspended')) return err.reason;
    if (typeof err.code === 'string' && /^[a-z][a-z0-9_]*$/.test(err.code)) return err.code;
    const m = String(err.meta?.message ?? err.message ?? '');
    return m;
  }
  return String(e);
}

/** Runs `fn` in a transaction that is rolled back whatever happens. */
export async function inWorld(fn: (w: World) => Promise<void>): Promise<void> {
  try {
    await prisma.$transaction(
      async (tx) => {
        const w = new World(tx);
        await w.asService();
        await fn(w);
        throw new Rollback();
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
