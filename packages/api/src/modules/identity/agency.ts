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

import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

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

export async function becomeAgency(tx: Tx, actor: Actor, input: AgencyFields & { slug: string }): Promise<{ slug: string }> {
  assertCan(actor, 'agency.manage', { ownerId: actor.id });
  const slug = input.slug.trim().toLowerCase();
  await tx.$queryRaw`
    SELECT public.become_agency(${input.business_name}, ${slug}, ${input.about_en ?? null}, ${input.about_am ?? null},
      ${input.office_address ?? null}, ${input.sub_city_id ?? null}::uuid, ${input.office_phone ?? null}, ${input.website ?? null},
      ${input.languages ?? []}::text[], ${input.logo_key ?? null}, ${input.cover_key ?? null})`;
  return { slug };
}

export async function updateAgency(tx: Tx, actor: Actor, input: AgencyFields): Promise<MyAgency> {
  assertCan(actor, 'agency.manage', { ownerId: actor.id });
  await tx.$queryRaw`
    SELECT public.update_agency_profile(${input.business_name}, ${input.about_en ?? null}, ${input.about_am ?? null},
      ${input.office_address ?? null}, ${input.sub_city_id ?? null}::uuid, ${input.office_phone ?? null}, ${input.website ?? null},
      ${input.languages ?? []}::text[], ${input.logo_key ?? null}, ${input.cover_key ?? null})`;
  const mine = await getMyAgency(tx, actor);
  if (!mine) throw new Error('not_agency');
  return mine;
}
