# ADR 0001 — Media storage: Supabase Storage instead of Cloudflare R2

- **Status:** Accepted
- **Date:** 2026-07-04
- **Deciders:** KirayLink platform team
- **Spec reference:** `project.md` §5.6 (media pipeline), §5.7 (CDN delivery); `apps/portal/TO_BE_IMPLEMENTED.md` §4.1

## Context

The original spec (§5.6) mandates **Cloudflare R2** with presigned direct uploads
and CDN delivery for listing media and documents. The implementation instead uses
**Supabase Storage** end to end:

- **Uploads:** signed upload URLs for authenticated owners/admins
  (`packages/api/src/media.ts`, `public/owner-media.ts`) and server-side
  service-role uploads for the guest "List Your Property" flow
  (`public/submit-media.ts`). Object *paths* (not public URLs) are stored in
  `ListingMedia.storage_url`, `OwnershipVerification.document_url`, etc.
- **Watermarking:** a Supabase **Edge Function** (`supabase/functions/watermark-image`)
  triggered by a Postgres INSERT webhook on `listing_media`; it downloads the
  original, composites a watermark with `sharp`, uploads the derivative, and
  writes `ListingMedia.watermarked_url`.
- **Delivery:** public surfaces read `watermarked_url` and pass it through
  Supabase's image-transformation CDN (`public/images.ts` variants). `next.config`
  `remotePatterns` is locked to the Supabase project hostname.

The entire pipeline — auth, signed uploads, DB-triggered transforms, and the image
CDN — is Supabase-native and already in production use.

## Decision

**Stay on Supabase Storage.** Do not migrate media to Cloudflare R2 at this time.
Treat the R2 requirement in §5.6/§5.7 as superseded by this ADR.

## Rationale

- **No functional gap.** Supabase Storage already provides presigned direct
  uploads, a service-role admin path, per-object access control, and CDN image
  transformations — the capabilities R2 was chosen for.
- **The watermark pipeline is coupled to Supabase.** The DB-webhook → Edge
  Function flow has no equivalent on R2; a migration would require rebuilding it
  as a Worker/queue, a significant rewrite with no user-visible benefit.
- **Operational simplicity.** One vendor for auth, DB, storage, functions, and
  CDN; one set of credentials; one hostname in `remotePatterns`.
- **Cost is not currently a driver.** R2's advantage is zero egress at high
  volume; at current traffic Supabase egress is not a material cost.

## Consequences

- Media object paths remain Supabase Storage paths; `getPublicImageUrl` keys off
  the `/storage/v1/object/public/` marker.
- Storage/DB integrity is enforced by the **media reconciliation cron**
  (`packages/api/src/cron/media-reconcile.ts`, §6.4) rather than an R2 lifecycle
  policy: it reports broken media/documents, reaps orphan objects past a grace
  window, and re-submits stuck watermark jobs.
- Approval gates re-confirm ownership-document presence in Supabase Storage
  (`storageObjectExists`, used by `approveOwnership` and `approveListing`).

## Revisit triggers

Reopen the R2 decision if any of these hold:

1. Storage **egress cost** becomes a material line item (high-traffic media
   browsing at scale).
2. A **multi-region / multi-CDN** delivery requirement emerges that Supabase's
   single-region CDN can't meet.
3. We move watermarking/transforms to an edge-compute platform anyway (at which
   point R2 + Workers becomes the natural pairing).
