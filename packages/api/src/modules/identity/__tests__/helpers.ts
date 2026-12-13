/** Shared fixtures for the identity module's database tests (S3.4). Not a test file. */
import { defaultVerificationDeps, type VerificationDeps } from '../verification';
import type { World } from '../../../__tests__/module-harness';

/** Storage that holds exactly the keys put in `present`, signs everything, and has a fixed clock-free uuid sequence. */
export function fakeDeps(
  present: Set<string> = new Set(),
): VerificationDeps & { present: Set<string>; sizes: Map<string, number>; deleted: string[] } {
  let n = 0;
  const sizes = new Map<string, number>();
  const deleted: string[] = [];
  return {
    ...defaultVerificationDeps,
    present,
    /** Per-key size overrides; a present key is 1 KiB unless set here. */
    sizes,
    /** Every key the service asked to delete (a refused upload). */
    deleted,
    objectExists: async (k) => present.has(k),
    objectSize: async (k) => (present.has(k) ? (sizes.get(k) ?? 1024) : null),
    deleteObjects: async (keys) => {
      deleted.push(...keys);
    },
    presignPut: async (k) => `https://r2.test/put/${k}`,
    presignGet: async (k) => `https://r2.test/get/${k}`,
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  };
}

export const DAY = 86_400_000;

/** `YYYY-MM-DD` of today plus `days` (UTC), the way the SQL `current_date` and the service both see the calendar. */
export function dayFromNow(days: number): string {
  return new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
}

/** A lister with a verified phone, as an individual, with a name. */
export async function individual(w: World, name = 'Abebe Kebede Tadesse'): Promise<string> {
  const id = await w.lister();
  await w.rows(`UPDATE profiles SET full_name = $2, account_type = 'individual' WHERE id = $1::uuid`, id, name);
  return id;
}

/** A lister with a verified phone and an agency page. */
export async function agency(w: World, businessName = 'Habesha Homes Real Estate'): Promise<string> {
  const id = await w.lister();
  await w.rows(`UPDATE profiles SET full_name = 'Agency Owner', account_type = 'agency' WHERE id = $1::uuid`, id);
  await w.rows(
    `INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, $2, $3)`,
    id, businessName, `agency-${id.slice(0, 8)}`,
  );
  return id;
}

export function keysFor(profile: string, n = 2, ext = 'jpg'): string[] {
  return Array.from({ length: n }, () => `verifications/${profile}/${crypto.randomUUID()}.${ext}`);
}

/** A `submitted` row straight in the table (service role), with evidence that exists in `deps`. */
export async function submittedRow(
  w: World,
  profile: string,
  deps: ReturnType<typeof fakeDeps>,
  opts: { kind?: 'identity' | 'business_license'; expiresOn?: string | null; name?: string } = {},
): Promise<{ id: string; keys: string[] }> {
  const kind = opts.kind ?? 'identity';
  const keys = keysFor(profile, 2);
  for (const k of keys) deps.present.add(k);
  const r = await w.one<{ id: string }>(
    `INSERT INTO verifications (profile_id, kind, status, document_type, document_no, name_on_document, evidence_keys, expires_on)
     VALUES ($1::uuid, $2::"VerificationKind", 'submitted', $3, 'ET-123456', $4, $5::text[], $6::date) RETURNING id`,
    profile, kind, kind === 'identity' ? 'national_id' : 'trade_license', opts.name ?? 'Abebe Kebede Tadesse', keys,
    opts.expiresOn === undefined ? (kind === 'business_license' ? dayFromNow(300) : null) : opts.expiresOn,
  );
  return { id: r.id, keys };
}

/** Run as service role and approve a row the same way a moderator's door would not: straight, for fixtures of later states. */
export async function approvedRow(
  w: World,
  profile: string,
  kind: 'identity' | 'business_license' | 'phone' = 'identity',
  expiresOn: string | null = null,
): Promise<string> {
  const r = await w.one<{ id: string }>(
    `INSERT INTO verifications (profile_id, kind, status, document_type, expires_on, reviewed_at)
     VALUES ($1::uuid, $2::"VerificationKind", 'approved', $3, $4::date, now()) RETURNING id`,
    profile, kind, kind === 'identity' ? 'national_id' : kind === 'business_license' ? 'trade_license' : 'otp', expiresOn,
  );
  return r.id;
}

export async function notices(w: World, recipient: string): Promise<{ key: string; entity_id: string; vars: Record<string, unknown> }[]> {
  await w.asService();
  const rows = await w.rows<{ payload: { key: string; entity_id: string; vars: Record<string, unknown> } }>(
    `SELECT payload FROM job_outbox WHERE kind = 'notification.send' AND payload->>'recipient_id' = $1 AND payload->>'key' LIKE 'verification.%' ORDER BY id`,
    recipient,
  );
  return rows.map((r) => ({ key: r.payload.key, entity_id: r.payload.entity_id, vars: r.payload.vars }));
}
