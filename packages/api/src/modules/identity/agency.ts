/**
 * `identity` — the agency account (S3.5, spec `listing-lifecycle.md` §4, `roles-and-permissions.md` §1).
 *
 * "Become an agency" moves `profiles.account_type` to `agency` and creates the public `agency_profiles` row in one
 * transaction. `profiles` is not writable by `authenticated`, so the write is the SECURITY DEFINER door `become_agency`
 * (and `update_agency_profile` for edits); the authority is the matrix key `agency.manage`, asked first, and the SQL repeats
 * only that the caller is an active `user` who owns the row. The licence check that follows is the S3.4 verification flow.
 *
 * What a validation refuses is raised by the SQL with a stable code: `invalid_business_name`, `invalid_slug`, `slug_taken`,
 * `already_agency`, `not_agency`, `invalid_sub_city`, `invalid_phone`, `invalid_website`, `invalid_languages`, `invalid_about`,
 * `invalid_media_key`.
 */

import { randomUUID } from 'node:crypto';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { deleteStorageObjects, presignStoragePut, storageObjectSize } from '../../storage';
import { checkUploadedObjects } from '../../storage/upload-size';

/** The limits of a logo or cover, for the web's upload action and the app's upload slot alike. */
export const AGENCY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const AGENCY_IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const AGENCY_IMAGE_PRESIGN_TTL_SECONDS = 300;

export type AgencyImageKind = 'logo' | 'cover';

export interface AgencyImageDeps {
  uuid(): string;
  presignPut(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  objectSize(key: string): Promise<number | null>;
  deleteObjects(keys: string[]): Promise<unknown>;
}

const defaultImageDeps: AgencyImageDeps = {
  uuid: randomUUID,
  presignPut: (key, type, ttl) => presignStoragePut(key, type, ttl),
  objectSize: (key) => storageObjectSize(key),
  deleteObjects: (keys) => deleteStorageObjects(keys),
};

/** A new object key under the profile's own prefix. Never taken from the client: a presigned PUT authorises exactly this key. */
export const newAgencyImageKey = (profileId: string, kind: AgencyImageKind, ext: string, uuid: string): string =>
  `agencies/${profileId}/${kind}-${uuid}.${ext}`;

/**
 * A presigned PUT for a logo or cover, for a client that uploads straight to the bucket (the app). The declared type and size are
 * checked here; a presigned PUT cannot cap the size, so `becomeAgency` / `updateAgency` ask the object itself before keeping it.
 */
export async function requestAgencyImageUpload(
  tx: Tx,
  actor: Actor,
  input: { kind: AgencyImageKind; content_type: string; size_bytes: number },
  deps: AgencyImageDeps = defaultImageDeps,
): Promise<{ key: string; upload_url: string; content_type: string; expires_in: number }> {
  void tx;
  assertCan(actor, 'agency.manage', { ownerId: actor.id });
  const ext = AGENCY_IMAGE_EXT[input.content_type];
  if (!ext) throw new DomainError('unsupported_format');
  if (!(input.size_bytes > 0) || input.size_bytes > AGENCY_IMAGE_MAX_BYTES) throw new DomainError('file_too_large');
  const key = newAgencyImageKey(actor.id, input.kind, ext, deps.uuid());
  const upload_url = await deps.presignPut(key, input.content_type, AGENCY_IMAGE_PRESIGN_TTL_SECONDS);
  return { key, upload_url, content_type: input.content_type, expires_in: AGENCY_IMAGE_PRESIGN_TTL_SECONDS };
}

/**
 * A picture that is new on this save must be there and within the cap. Only the caller's own keys are looked at (and removed when too
 * big): any other key is left to the door, which refuses it.
 */
async function assertImagesStored(actor: Actor, keys: (string | null | undefined)[], deps: AgencyImageDeps): Promise<void> {
  const own = keys.filter((k): k is string => !!k && k.startsWith(`agencies/${actor.id}/`) && !k.includes('..'));
  if (own.length === 0) return;
  const verdict = await checkUploadedObjects(own, {
    maxBytes: AGENCY_IMAGE_MAX_BYTES,
    size: deps.objectSize,
    remove: async (refused) => void (await deps.deleteObjects(refused)),
  });
  if (verdict === 'file_too_large') throw new DomainError('file_too_large');
  if (verdict === 'missing') throw new DomainError('invalid_media_key');
}

export interface AgencyFields {
  business_name: string;
  about_en?: string | null;
  about_am?: string | null;
  office_address?: string | null;
  sub_city_id?: string | null;
  office_phone?: string | null;
  website?: string | null;
  languages?: string[];
  /** Object keys under `agencies/<profile>/`, minted by the upload action. */
  logo_key?: string | null;
  cover_key?: string | null;
}

export interface MyAgency extends Required<Omit<AgencyFields, 'sub_city_id' | 'languages'>> {
  slug: string;
  sub_city_id: string | null;
  languages: string[];
  license_number: string | null;
}

/** The caller's own agency page, or `null` when they have none. */
export async function getMyAgency(tx: Tx, actor: Actor): Promise<MyAgency | null> {
  // permissions: n/a — a read of the caller's own agency row (`my_agency()` is keyed on `auth.uid()`).
  void actor;
  const rows = await tx.$queryRaw<(Omit<MyAgency, 'sub_city_id'> & { sub_city_id: string | null })[]>`SELECT * FROM public.my_agency()`;
  return rows[0] ?? null;
}

/** Is `slug` free? (Format is checked by the door; this is for the form's live hint.) */
export async function isSlugAvailable(tx: Tx, actor: Actor, input: { slug: string }): Promise<boolean> {
  // permissions: n/a — answers whether a public URL is taken, which anyone can see by visiting it.
  void actor;
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public.agency_slug_available(${input.slug}) AS ok`;
  return rows[0]?.ok === true;
}

export async function becomeAgency(
  tx: Tx,
  actor: Actor,
  input: AgencyFields & { slug: string },
  deps: AgencyImageDeps = defaultImageDeps,
): Promise<{ slug: string }> {
  assertCan(actor, 'agency.manage', { ownerId: actor.id });
  await assertImagesStored(actor, [input.logo_key, input.cover_key], deps);
  const slug = input.slug.trim().toLowerCase();
  await tx.$queryRaw`
    SELECT public.become_agency(${input.business_name}, ${slug}, ${input.about_en ?? null}, ${input.about_am ?? null},
      ${input.office_address ?? null}, ${input.sub_city_id ?? null}::uuid, ${input.office_phone ?? null}, ${input.website ?? null},
      ${input.languages ?? []}::text[], ${input.logo_key ?? null}, ${input.cover_key ?? null})`;
  return { slug };
}

export async function updateAgency(tx: Tx, actor: Actor, input: AgencyFields, deps: AgencyImageDeps = defaultImageDeps): Promise<MyAgency> {
  assertCan(actor, 'agency.manage', { ownerId: actor.id });
  const before = await getMyAgency(tx, actor);
  await assertImagesStored(
    actor,
    [input.logo_key === before?.logo_key ? null : input.logo_key, input.cover_key === before?.cover_key ? null : input.cover_key],
    deps,
  );
  await tx.$queryRaw`
    SELECT public.update_agency_profile(${input.business_name}, ${input.about_en ?? null}, ${input.about_am ?? null},
      ${input.office_address ?? null}, ${input.sub_city_id ?? null}::uuid, ${input.office_phone ?? null}, ${input.website ?? null},
      ${input.languages ?? []}::text[], ${input.logo_key ?? null}, ${input.cover_key ?? null})`;
  const mine = await getMyAgency(tx, actor);
  if (!mine) throw new Error('not_agency');
  return mine;
}
