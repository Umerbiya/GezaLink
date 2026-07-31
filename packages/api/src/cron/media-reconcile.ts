import 'server-only';
import { prisma } from '@Gezalink/database';
import { getSupabaseAdmin } from '../supabase-admin';
import { MEDIA_BUCKET, splitStoragePath } from '../storage';
import { logger } from '../logger';
import { reportAlert } from '../observability';

// ============================================================================
// MEDIA RECONCILIATION CRON  (§6.4 — Upload reconciliation)
// ============================================================================
//
// Schedule: daily. Reconciles Supabase Storage against the DB in two passes:
//
//  1. BROKEN MEDIA  — `ListingMedia`/verification/legal rows whose `storage_url`
//     has no backing object. These are silent data-loss (a listing shows no
//     photo, an ownership doc can't be produced in a dispute). Reported, never
//     auto-deleted — a missing file is an incident to investigate, not to hide.
//
//  2. ORPHAN OBJECTS — objects in a *media* folder with no referencing DB row
//     (e.g. an upload whose DB write failed after the object was stored). Deleted
//     once older than ORPHAN_GRACE_MS so in-flight uploads are never reaped. Only
//     media folders are swept; document folders are never auto-cleaned.
//
// Watermarking is now applied synchronously in the upload route before the object
// is stored, so there is no async watermark job to retry here.
//
// Per-item failures are non-fatal: they're counted and the batch continues.
// The job reports counts + small samples; detailed lines go to structured logs.
// ============================================================================

const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000; // 24h — don't reap in-flight uploads
const LIST_LIMIT = 1000; // objects listed per folder

export interface MediaReconcileResult {
  scannedRefs: number;
  scannedFolders: number;
  brokenMedia: number;
  brokenDocuments: number;
  orphansDeleted: number;
  orphansSkippedInGrace: number;
  errors: number;
  brokenSample: string[]; // up to 20 paths for quick triage
  timestamp: string;
}

type RefKind = 'media' | 'ownership_doc' | 'identity_doc' | 'legal_doc';

interface StorageRef {
  path: string;
  kind: RefKind;
  id: string;
}

export async function runMediaReconcileCron(): Promise<MediaReconcileResult> {
  const now = Date.now();
  const supabase = getSupabaseAdmin();

  const result: MediaReconcileResult = {
    scannedRefs: 0,
    scannedFolders: 0,
    brokenMedia: 0,
    brokenDocuments: 0,
    orphansDeleted: 0,
    orphansSkippedInGrace: 0,
    errors: 0,
    brokenSample: [],
    timestamp: new Date(now).toISOString(),
  };

  // ── Gather every DB-referenced object path ────────────────────────────────
  const [media, ownershipDocs, identityDocs, legalDocs] = await Promise.all([
    // Images only — this sweep reconciles Supabase Storage; video rows live in
    // R2 (storage_url is an R2 key) and would otherwise be flagged broken here.
    prisma.listingMedia.findMany({ where: { media_type: 'image' }, select: { id: true, storage_url: true } }),
    prisma.ownershipVerification.findMany({ select: { id: true, document_url: true } }),
    prisma.identityVerification.findMany({ select: { id: true, document_url: true } }),
    prisma.legalDocument.findMany({ select: { id: true, storage_url: true } }),
  ]);

  const refs: StorageRef[] = [
    ...media.map((m) => ({ path: m.storage_url, kind: 'media' as const, id: m.id })),
    ...ownershipDocs.map((d) => ({ path: d.document_url, kind: 'ownership_doc' as const, id: d.id })),
    ...identityDocs.map((d) => ({ path: d.document_url, kind: 'identity_doc' as const, id: d.id })),
    ...legalDocs.map((d) => ({ path: d.storage_url, kind: 'legal_doc' as const, id: d.id })),
  ].filter((r) => !!r.path);

  result.scannedRefs = refs.length;

  // ── Group refs by parent folder so we list each folder exactly once ────────
  const byFolder = new Map<string, StorageRef[]>();
  for (const ref of refs) {
    const { folder } = splitStoragePath(ref.path);
    const bucket = byFolder.get(folder) ?? [];
    bucket.push(ref);
    byFolder.set(folder, bucket);
  }
  result.scannedFolders = byFolder.size;

  for (const [folder, folderRefs] of byFolder) {
    try {
      // Paginate: guest submissions share flat folders (`submissions/photos`)
      // that can exceed LIST_LIMIT. Without full pagination, a referenced object
      // beyond the first page would be falsely flagged broken, and orphans there
      // under-cleaned. Walk all pages so both passes see the complete folder.
      const present = new Map<string, { created_at?: string | null }>();
      let offset = 0;
      let listError = false;
      for (; ;) {
        const { data: objects, error } = await supabase
          .storage
          .from(MEDIA_BUCKET)
          .list(folder, { limit: LIST_LIMIT, offset });

        if (error) {
          result.errors++;
          listError = true;
          logger.error({ action: 'mediaReconcile.list', folder, offset, error: error.message });
          break;
        }

        const page = objects ?? [];
        for (const obj of page) {
          // Directory placeholders come back with a null id; skip them.
          if ((obj as { id?: string | null }).id === null) continue;
          present.set(obj.name, { created_at: (obj as { created_at?: string | null }).created_at });
        }

        if (page.length < LIST_LIMIT) break;
        offset += LIST_LIMIT;
      }

      // Fail-closed: if the folder couldn't be fully listed, skip both passes for
      // it — never report broken or delete orphans off a partial view.
      if (listError) continue;

      // Pass 1 — broken: a DB row points at an object that isn't there.
      const referencedNames = new Set<string>();
      for (const ref of folderRefs) {
        const { fileName } = splitStoragePath(ref.path);
        referencedNames.add(fileName);
        if (!present.has(fileName)) {
          if (ref.kind === 'media') result.brokenMedia++;
          else result.brokenDocuments++;
          if (result.brokenSample.length < 20) result.brokenSample.push(ref.path);
          logger.warn({ action: 'mediaReconcile.broken', kind: ref.kind, id: ref.id, path: ref.path });
        }
      }

      // Pass 2 — orphans: only sweep media folders (never document folders), and
      // only reap objects past the grace window so live uploads are untouched.
      const isMediaFolder = folderRefs.some((r) => r.kind === 'media');
      if (isMediaFolder) {
        for (const [name, meta] of present) {
          if (referencedNames.has(name)) continue;
          const createdMs = meta.created_at ? new Date(meta.created_at).getTime() : now;
          if (now - createdMs < ORPHAN_GRACE_MS) {
            result.orphansSkippedInGrace++;
            continue;
          }
          const objectPath = folder ? `${folder}/${name}` : name;
          const { error: rmError } = await supabase.storage.from(MEDIA_BUCKET).remove([objectPath]);
          if (rmError) {
            result.errors++;
            logger.error({ action: 'mediaReconcile.orphanDelete', path: objectPath, error: rmError.message });
          } else {
            result.orphansDeleted++;
            logger.info({ action: 'mediaReconcile.orphanDeleted', path: objectPath });
          }
        }
      }
    } catch (err: any) {
      result.errors++;
      logger.error({ action: 'mediaReconcile.folder', folder, error_type: err?.name, message: err?.message });
    }
  }

  logger.info({ action: 'mediaReconcile', ...result, brokenSample: undefined });

  // §6.3 — a storage/DB mismatch is a reconciliation incident: broken media is
  // silent data-loss and broken documents can be a legal-integrity problem.
  if (result.brokenMedia > 0 || result.brokenDocuments > 0) {
    reportAlert('Media reconciliation found broken storage references', {
      area: 'media-reconcile',
      action: 'runMediaReconcileCron',
      broken_media: result.brokenMedia,
      broken_documents: result.brokenDocuments,
      sample: result.brokenSample.join(', '),
    });
  }

  return result;
}
