'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { alertFrequencyOf, isAlertFrequency, withAlertFrequency } from '@Gezalink/core-sdk/saved-searches';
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
/**
 * Changes how often a saved search may alert (S6.3). The choice lives in the row's `filters` (`alert_frequency`, with the app's `notify`
 * kept equal), so this reads the row, writes the two keys and leaves every other filter as it was. Another person's id matches no row.
 */
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses
export async function setSavedSearchAlert(id: string, frequency: string) {
  try {
    if (!isAlertFrequency(frequency)) return { data: null, error: 'Invalid alert frequency' };
    const { data: session } = await getServerSession();
    if (!session?.user?.id) return { data: null, error: 'Not authenticated' };

    const row = await prisma.savedSearch.findFirst({
      where: { id, profile_id: session.user.id },
      select: { filters: true },
    });
    if (!row) return { data: null, error: 'Saved search not found' };

    const filters = (row.filters && typeof row.filters === 'object' && !Array.isArray(row.filters) ? row.filters : {}) as object;
    if (alertFrequencyOf(filters) === frequency) return { data: { frequency }, error: null };
    await prisma.savedSearch.updateMany({
      where: { id, profile_id: session.user.id },
      data: { filters: withAlertFrequency(filters, frequency) as Prisma.InputJsonValue },
    });
    return { data: { frequency }, error: null };
  } catch (e) {
    console.error('[setSavedSearchAlert]', e);
    return { data: null, error: 'Failed to update saved search' };
  }
}
