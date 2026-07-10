/**
 * SystemConfiguration accessor (pr.web-portal §1.3).
 *
 * The table is append-only versioned: every edit inserts a new row and the
 * "current" config is the most recent by created_at, so any historical
 * calculation that read the config remains reproducible. This is the single
 * read path used everywhere the live config is needed.
 *
 * Plain server-side module (not a 'use server' action): it returns a raw Prisma
 * row whose Decimal fields are not client-serializable — callers that expose it
 * to a client must serialize first (see getSystemConfig).
 */
'use server';
import { prisma } from '@Gezalink/database';

/**
 * The current (most-recent) SystemConfiguration version. Seeds a default row the
 * first time if the table is empty (there is normally always at least one).
 */
export async function getCurrentSystemConfig() {
  const existing = await prisma.systemConfiguration.findFirst({
    orderBy: { created_at: 'desc' },
  });
  if (existing) return existing;
  return prisma.systemConfiguration.create({ data: {} });
}
