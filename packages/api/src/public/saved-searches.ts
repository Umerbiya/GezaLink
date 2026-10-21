'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';

/**
 * Saved-search sync + CRUD (web marketplace §2.6 / §3.5). Session-guarded and
 * idempotent: the login bulk-merge skips drafts whose name already exists for
 * the profile so re-runs (e.g. a duplicate SIGNED_IN) don't create duplicates.
 */

interface SavedSearchDraftInput {
  name: string;
  filters: unknown;
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function syncGuestSavedSearches(drafts: SavedSearchDraftInput[]) {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };
    if (!drafts || drafts.length === 0) return { data: { synced: 0 }, error: null };

    const profileId = session.user.id;

    const existing = await prisma.savedSearch.findMany({
      where: { profile_id: profileId },
      select: { name: true },
    });
    const existingNames = new Set(existing.map((e) => e.name));

    let synced = 0;
    for (const draft of drafts) {
      if (!draft?.name || existingNames.has(draft.name)) continue;
      try {
        await prisma.savedSearch.create({
          data: {
            profile_id: profileId,
            name: draft.name,
            filters: (draft.filters ?? {}) as Prisma.InputJsonValue,
          },
        });
        existingNames.add(draft.name);
        synced++;
      } catch {
        /* ignore individual failures */
      }
    }

    return { data: { synced }, error: null };
  } catch (e) {
    console.error('[syncGuestSavedSearches]', e);
    return { data: null, error: 'Failed to sync saved searches' };
  }
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function listSavedSearches() {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    const rows = await prisma.savedSearch.findMany({
      where: { profile_id: session.user.id },
      orderBy: { created_at: 'desc' },
    });
    return { data: rows, error: null };
  } catch (e) {
    console.error('[listSavedSearches]', e);
    return { data: null, error: 'Failed to load saved searches' };
  }
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function createSavedSearch(input: { name: string; filters: unknown }) {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    const row = await prisma.savedSearch.create({
      data: {
        profile_id: session.user.id,
        name: input.name,
        filters: (input.filters ?? {}) as Prisma.InputJsonValue,
      },
    });
    return { data: row, error: null };
  } catch (e) {
    console.error('[createSavedSearch]', e);
    return { data: null, error: 'Failed to create saved search' };
  }
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function deleteSavedSearch(id: string) {
  try {
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    // Scope the delete to the owner so a client can't remove others' rows.
    await prisma.savedSearch.deleteMany({ where: { id, profile_id: session.user.id } });
    return { data: { ok: true }, error: null };
  } catch (e) {
    console.error('[deleteSavedSearch]', e);
    return { data: null, error: 'Failed to delete saved search' };
  }
}
