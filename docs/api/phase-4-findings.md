# Phase 4 findings — storage on Cloudflare R2

**Status:** Phase 4 complete. **Gate OPEN, with one criterion outstanding** (§5 — a
Cloudflare dashboard step).
**Run:** 2026-09-29, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §7 and
[`r2-migration-runbook.md`](../r2-migration-runbook.md), whose Phase 2–4 notes
describe most of what was already in place.

Reproduce with:

```bash
set -a && source apps/portal/.env && set +a
infra/scripts/verify-phase4.sh
```

---

## 0. Summary

Supabase Storage is no longer written to and no longer read from. Every upload path
— portal admin, guest submit, owner self-serve, broker, and the five mobile presign
actions — now writes to Cloudflare R2, and every read resolves through the CDN or an
expiring presigned URL.

One thing changed that the plan did not ask for, and it is the important part:
**documents no longer share a bucket with public media.** §1 explains why that was
not optional.

| Gate section | Result |
|---|---|
| A. Configuration | **PASS** — media bucket + CDN base set; private bucket reported OPEN (§5) |
| B. Object parity | **PASS** — R2 holds all 35 Supabase objects at matching byte size, after copying 4 this phase found missing (§2) |
| C. The public/private split | **PASS** — every prefix routes correctly, unknown prefixes default to private, no document prefix is CDN-fetchable |
| D. No write path targets Supabase | **PASS** — one deliberate exception (`storage/mirror.ts`), dual-write helpers gone |
| E. Reads through the CDN | **PASS** — sampled one object per public prefix, all 200 |
| F. Tests | **PASS** — 274 `@Gezalink/api` (36 new), 252 `@Gezalink/api-server`, workspace type-check 8/8 |

Five things came out differently from the plan. One is a security problem the
plan's own design would have created (§1); one is a data gap the previous migration
script could not see (§2); one is a count (§3); one is an internal contradiction in
§4.4 (§4); and one is the criterion left open, with the exact step needed (§5).

---

## 1. One bucket would have published every ownership document

**This is the finding of Phase 4.**

The plan's §4.2 is a table of four rewrites, and the first row is:

| Export | Current | New |
|---|---|---|
| `MEDIA_BUCKET` | `'media'` | `R2_MEDIA_BUCKET` |

One bucket in, one bucket out — mirroring the Supabase `media` bucket, which held
everything. Carried out literally, that puts these objects into `gezalink-media`:

```
verifications/ownership/{listingId}/…    title deeds and ownership proofs
verifications/identity/{profileId}/…     national IDs and passports
identity-docs/{userId}/…                 owner identity documents
agreements/{agreementId}/…               photographed, signed lease agreements
deals/documents/…                        deal paperwork
submissions/documents/…                  guest-supplied ownership proofs
```

`gezalink-media` is **attached to a public CDN custom domain**. That is the whole
point of it — `resolveMediaUrl` builds `https://cdn.…/<key>` and nothing signs it.
So every file above would have been readable by anyone with the key: no signature,
no expiry, no access log, and cached at the edge.

The two stores are not equivalent, and that is the trap. Supabase's `media` bucket
was nominally "public", but every document read in this codebase went through
`createSignedUrl()` or `download()` with the service-role key — so a document was
never fetchable without a signature, whatever the bucket's flag said. R2 removes the
per-request auth engine entirely (`storage/r2.ts`'s own header says so: *"R2 has no
per-request auth engine — reads go through the public custom domain"*). Moving the
same keys across turns "public bucket, private read path" into "public bucket,
public read path".

The runbook already had the answer and the plan did not connect it. Its Phase 1,
step 1 provisions **two** buckets:

> `gezalink-media` — public reads (via custom domain) …
> `gezalink-docs` — private, presigned URLs only. **Not migrated in Phase 2** (docs
> stay on Supabase until Phase 6).

Phase 4's goal is "Supabase Storage holds nothing we read", which *requires* moving
the documents. So they move — into `gezalink-docs`, not `gezalink-media`.

Worth naming precisely how close this was to shipping: the runbook's own cache rules
include

> Match `Hostname eq "cdn.dangts.et" and URI Path starts_with "/submissions/"` →
> *Bypass cache*.

`submissions/` is where guest ownership proofs go. A rule was already written to
serve that prefix publicly-but-uncached — i.e. the exposure had been designed around
rather than noticed.

### How the split works

`packages/api/src/storage.ts` holds one prefix allow-list and one function:

```ts
const PUBLIC_PREFIXES = ['listings/', 'videos/', 'avatars/', 'seed/', 'submissions/photos/'];
export function bucketForKey(key: string): 'media' | 'docs' { … }
```

Four properties make it worth trusting:

- **The default is private.** An unrecognised prefix is a document. Getting it wrong
  the safe way means a new public prefix needs a signature and someone notices in a
  minute; getting it wrong the unsafe way means an identity document is
  world-readable and nobody notices at all.
- **It is prefix-exact, not first-segment.** `submissions/photos/` is public and
  `submissions/documents/` is not — sibling prefixes on opposite sides of the
  boundary, written by the *same function* in `submit-media.ts` switching on `kind`.
  A first-segment check would have made both public.
- **A missing private bucket fails closed.** `R2_DOCS_BUCKET` has no fallback to the
  media bucket. `putStorageObject()` throws with a named error instead. A
  misconfiguration must not be the thing that publishes an identity document, and
  "it worked in staging where DOCS wasn't set" is exactly how that happens.
- **`presignStorageGet()` returns `null` for a public key.** Signing a CDN object
  would produce a slower, uncacheable, expiring URL for something already public —
  three downsides and no benefit.

`storage-routing.test.ts` asserts all of it as an inventory of every prefix the
codebase actually writes, read off the call sites.

### And the timing made it free

The Phase 0 inventory (`infra/postgres/extracted/storage-objects.tsv`) shows the
live bucket contains **35 objects: `listings/` (18), `seed/` (15), `avatars/` (2)**
— and not one document. Every document path above has either never been exercised in
production or was writing to a bucket that does not exist (§3). So there was nothing
to migrate and nothing to re-classify: only a split to get right before the first
real document arrives. A year from now it would have been a backfill with a
disclosure attached.

---

## 2. The previous migration script could not see 4 of the objects

The runbook records Phase 3 (bulk copy) as **DONE**, with:

> Second run: 12/12 already present, 0 mirrored. ✅ Parity confirmed.

That was true, and it was not parity. `scripts/bulk-copy-media-to-r2.ts` iterates
`public.listing_media` and copies the keys it finds there. Anything in the bucket
that no `listing_media` row points at is invisible to it.

Measured against the live bucket, that was **4 objects**:

```
avatars/0e8d9aa9-…/1785566057927-ktign7.webp    97,544 bytes
avatars/0e8d9aa9-…/1786034059876-1uxiy3.webp    22,878 bytes
listings/7d6d93ca-…/1785708651904-eqq4jb.webp  162,356 bytes
listings/7d6d93ca-…/1785708655825-aidvj6.webp  109,246 bytes
```

The avatars are referenced by `profiles.avatar_url` — a different table the script
never looked at. (The runbook even predicted the *consequence* without connecting it
to the script: *"Pre-existing avatars uploaded before this cutover remain in the
Supabase `media` bucket and will 404 through the CDN — no backfill script; affected
users just re-upload."* They no longer have to.) The two `listings/` keys belong to
a listing whose media rows had been replaced.

So `scripts/reconcile-media-to-r2.ts` enumerates the **bucket**, not a table. The
lesson generalises past this phase: *a storage reconcile driven by application rows
can only prove the rows are satisfied, never that the store holds nothing else.*

Three other things it does that the plan's `rclone check` sketch would not:

- **Compares byte sizes, not just names.** A same-key/different-size object is a
  truncated or interrupted copy, which a name-only check reports as success.
- **Re-lists after copying** rather than counting PUTs that did not throw.
- **Diffs against the committed Phase 0 inventory** and prints the drift, so the
  gate's "35 objects / 5,292,954 bytes" stays a measurement rather than a memory.

It deliberately does not use `rclone`: the bucket is 35 objects, and requiring an
`rclone.conf` with two configured remotes to verify a phase gate is a worse trade
than a script that runs from the env vars already in `.env`.

Run 2026-09-29: **4 copied, 0 failed, verified — R2 now holds all 35 at matching
size** (44 objects total, the extra 9 being videos and posters that never existed in
Supabase).

### `supabase-js` cannot be used from a script on Node 20

Small, but it would have blocked the gate. `createClient()` constructs a
`RealtimeClient` eagerly, and on Node < 22:

```
Error: Node.js 20 detected without native WebSocket support.
```

…thrown before any storage call happens. The reconcile script talks to the Storage
REST API with plain `fetch` instead — three endpoints and a bearer token, no
dependency and no Node-major requirement. Worth remembering for Phase 9's scheduler
and Phase 11's cutover scripts, which have the same shape.

---

## 3. Two buckets in the code that do not exist, and five presign actions where the plan counted one

### `'ownership-docs'` and `'verifications'` were never created

`public/owner-verification.ts` uploaded to a bucket named `'ownership-docs'`;
`public/owner-auth.ts` to one named `'verifications'`. The Phase 0 inventory
(`infra/postgres/extracted/storage-buckets.txt`) lists exactly **one** bucket on the
live project:

```
media|media|true|5242880
```

Neither of the other two exists, so both `createSignedUploadUrl()` calls have been
returning "Bucket not found" for as long as they have been there. **The owner
ownership-document and identity-document upload flows have never worked in
production.** That is also why re-pointing them needed no migration.

Both now write to the private bucket under explicit prefixes
(`verifications/ownership/`, `identity-docs/`). `owner-verification.ts` also gained
a real improvement in passing: it used to `download()` the uploaded file to hash it,
and now reads it back through `getStorageObject()` — same behaviour, but the
comment explaining *why* the server re-reads bytes it was just told about (a
client-supplied hash makes the duplicate check forgeable) is now written down.

### The Edge Function is five actions across eleven call sites

§4.3 says:

> `POST /v1/media/video/presign` → `getSignedUrl(PutObjectCommand)` … 6 mobile call
> sites

`supabase/functions/presign-video-upload` is named for what it originally did and
has since grown four more actions:

| Action | New route | What it does |
|---|---|---|
| `presign` | `POST /v1/media/video/presign` | sign a PUT for a pending video row's key |
| `presign_poster` | `POST /v1/media/video/poster/presign` | sign a PUT for that video's poster, key derived server-side |
| `confirm` | `POST /v1/media/video/confirm` | HEAD the object, enforce the 50MB cap, flip to `ready` |
| `presign_photo` | `POST /v1/media/photo/presign` | sign a PUT for a listing photo, key minted server-side |
| `presign_avatar` | `POST /v1/media/avatar/presign` | sign a PUT for the caller's own avatar |

across **11** call sites, not 6. Shipping only the video presign would have left
photo and avatar uploads with no REST equivalent — a gap Phase 8 would have
discovered as "the camera button does nothing".

Two details preserved deliberately:

- **The response shapes are the Edge Function's, byte for byte**
  (`{ upload_url, object_key }`, `{ upload_url, content_type }`,
  `{ upload_url, poster_key }`). The mobile clients read `data.upload_url` out of
  `supabase.functions.invoke()`, which wraps the body as `data` — so the Phase 3
  envelope unwraps to exactly the same object through `packages/api-client`'s
  `call()`, and Phase 8 changes the transport without touching the destructuring.
- **`confirm` is the actual enforcement point for the 50MB cap.** A presigned single
  PUT cannot constrain `Content-Length` at the signature level, so the only way to
  know what the client really sent is to HEAD afterwards. That is not a detail worth
  losing in a port.

These five are also the only routes in the Fastify service that do **not** go
through `withUser`, and the reason is worth stating where someone will read it:
`listing_media` has RLS enabled with **no policy**, so `authenticated` reads nothing
at all. The Edge Function had the same constraint and solved it the same way — a
service-role client plus its own ownership checks. So those checks are written out
explicitly in `routes/v1/media.ts`, every one against the session id, and the file
says that they are the entire boundary.

---

## 4. §4.4 asks for two things that cannot both be true

The plan's §4.4, two sentences apart:

> …the Supabase branch becomes dead code — **delete it in Phase 12, not now** —
> keeping it means a bad CDN env var degrades rather than breaks.

> Also drop the Supabase hostname from `apps/portal/next.config.ts`
> `remotePatterns` (and `SUPABASE_PROJECT_REF` with it).

If `NEXT_PUBLIC_MEDIA_CDN_BASE` is unset or wrong, `resolveMediaUrl` falls back to a
Supabase Storage URL — and with that host removed from `remotePatterns`,
`/_next/image` rejects it outright. The fallback would exist and be unusable, which
is strictly worse than not having one: instead of slightly slower images you get a
page of broken ones, which is the exact failure the fallback was kept to avoid.

So **both stay**, and they leave together in Phase 12. The reasoning is written into
`next.config.ts` beside the patterns, because the next person to read §4.4 will
otherwise "finish the job" and remove one half.

`SUPABASE_PROJECT_REF` stays with them — it is what builds the hostname.

---

## 5. What is left open, and the one step that closes it

**`gezalink-docs` does not exist yet, and cannot be created from here.**

The R2 API token in `apps/portal/.env` is scoped to `gezalink-media` — measured:

```
ListBuckets      → AccessDenied
HeadBucket gezalink-docs  → 403
HeadBucket gezalink-media → 200
```

That is the runbook's Phase 1 step 4 working as designed (it issues two
bucket-scoped tokens), and it means the private bucket needs a Cloudflare dashboard
action:

1. **R2 → Create bucket** → `gezalink-docs`, private, **no custom domain**, and do
   not enable the `r2.dev` public endpoint.
2. **Manage R2 API Tokens** → either widen the existing token to both buckets, or
   issue a second one and set `R2_DOCS_ACCESS_KEY_ID` / `R2_DOCS_SECRET_ACCESS_KEY`.
3. Set `R2_DOCS_BUCKET=gezalink-docs` wherever `R2_MEDIA_BUCKET` is set.

Until then: **every document write fails closed** with a named error, and nothing is
exposed. The code path is implemented and unit-tested; the two integration tests
that need a real private bucket skip themselves and the gate reports the criterion
as OPEN rather than passing it. Document uploads were already non-functional before
this phase (§3), so this is not a regression — but it is the one thing standing
between Phase 4 and a fully closed gate.

Also carried forward, smaller:

- **`storage/mirror.ts` survives on purpose.** `putDualWrite` and `deleteR2Mirror`
  are deleted — R2 is the store, so a "mirror" write would target something nothing
  reads. `mirrorSupabaseObjectToR2` stays because a `marketplace-app` /
  `partner-app` install that has **not taken the Phase 8 forced update** still
  uploads to Supabase through the client SDK and attaches the row through a SQL RPC,
  where no Node code sees the write. `cron/mirror-to-r2.ts` sweeps those every five
  minutes. Both go in Phase 12, with the resolver branch.
- **Manual QA is still manual.** §4.5's "image upload works from portal,
  marketplace-app, partner-app" and "video presign + upload works from both apps"
  cannot be asserted by a script — they need the apps. The runbook's Phase 4 list
  already tracks that pass; the code-side half is done and the gate covers it as far
  as HTTP can.

---

## 6. The reconcile cron would have deleted every video poster

Found while rewriting `cron/media-reconcile.ts` for R2. The runbook says it plainly,
under "Video poster thumbnails":

> A future R2-side reconcile (Phase 5) must treat `listings/**.jpg` whose base name
> matches a `videos/**` object as referenced, or it will delete posters.

A poster has **no `listing_media` row** by design — the gallery derives its URL from
the video's key by a documented swap (`videos/{id}/{base}.mp4` →
`listings/{id}/{base}.jpg`). So the orphan pass, which reaps public objects with no
referencing row after a 24-hour grace window, sees every poster as an orphan. Every
listing with a video would have silently lost its thumbnail, a day after upload.

`posterKeyForVideo()` is now derived from the **video rows** and the sweep skips
those keys, counting them as `postersProtected` so the protection is visible rather
than implicit. Three other corrections went in at the same time:

- **Videos are now in scope for the broken-ref pass.** The old version filtered to
  `media_type: 'image'` with the comment "video rows live in R2 … and would
  otherwise be flagged broken here" — correct when this swept Supabase, and now the
  reason a broken video row would never be reported.
- **Two buckets, listed separately.** Checking a document ref against the public
  bucket would report every document broken.
- **The orphan sweep defers rather than races.** `ListObjectsV2` gives
  `LastModified`, but rather than widen `listR2Objects` for one caller, the sweep is
  skipped entirely for a day when any `ListingMedia` row was created inside the
  grace window — and the count is reported, so a deferral does not look like "no
  orphans found".

`seed/` and `videos/` are excluded from the sweep: seeded imagery has no DB row and
would be reaped wholesale, and a video's lifecycle belongs to `confirmVideoUpload`.

---

## 7. Smaller corrections that were in the way

| Where | What | Why it mattered |
|---|---|---|
| `storage/r2.ts` | `import 'server-only'` removed | It throws outside a Next server context, and §4.3 puts the presign endpoints on the Fastify service — a plain Node process. Same constraint phase-2-findings §3.1 hit with `sendSms`. What `server-only` protected against (a client bundle reading `R2_SECRET_ACCESS_KEY`) is preserved more strongly: the module reads only non-`NEXT_PUBLIC_` vars, which Next never exposes, so a client import yields `undefined` and `isR2Enabled()` false rather than a leaked key. |
| `public/owner-media.ts` | `createSignedUrl(…, 3600)` → the CDN URL | Listing photos are public objects. The old comment said "storage_url is not public", which was true of Supabase's default read path and false of R2. The signed URL was slower (uncacheable), expired mid-session, and differed from the URL every other surface used for the same object. |
| `public/owner-media.ts` | key prefix `media/{listingId}/` → `listings/{listingId}/` | The prefix is what routes an object to the public bucket. `media/` is on no allow-list, so those uploads would have landed in the **private** bucket and then failed to render — the gallery resolves them through the CDN. It is also the prefix every other listing-photo writer already uses. |
| `verifications.ts`, `documents.ts`, `agreements.ts`, `media.ts` | dead Supabase admin clients deleted | Each held a local `getAdminSupabase()` whose only remaining caller was the storage write. Left behind they would be four more reasons `@supabase/supabase-js` cannot be dropped in Phase 12. |
| `storage.ts` | `deleteStorageObjectsForMedia` regrouped into `deleteStorageObjects` | The legacy-URL parsing was inline and duplicated in `media.ts`. It is now `normaliseLegacyMediaRef`, tested, and handles the case both copies got wrong: an absolute **Unsplash** URL (97 of them) owns no object, so it must yield nothing rather than being passed to `DeleteObjects` as a key. |
| `turbo.json` | R2 + Supabase vars added to the `test` task env | Without them turbo strips the credentials and the R2 integration suites skip themselves — the same trap Phase 3 hit with `DATABASE_URL`. The gate asserts the skip count. |

---

## 8. What Phase 5 inherits

**Realtime is next, and storage is out of its way.** Nothing in Phase 5's six
subscriptions touches an object store.

**`resolveMediaUrl` is unchanged and still the only resolver.** All four apps use
it; it accepts a bare key or a legacy absolute URL. Do not add a second URL builder.

**The private bucket is a boundary, not a convention.** If Phase 5 or later adds a
new key prefix, it is private until it is added to `PUBLIC_PREFIXES` in
`packages/api/src/storage.ts` — and adding it there is a deliberate decision that
`storage-routing.test.ts` will make you state.

**Do not reintroduce a dual write.** `putDualWrite` is gone. A write that also went
to Supabase would be writing to a store nothing reads, and it is the thing that made
the old delete path a two-step "delete then best-effort mirror-delete".

**`storage/mirror.ts` and `cron/mirror-to-r2.ts` are on a clock.** They exist for
mobile builds that predate Phase 8's forced update. Once that has shipped and the
30-day window has closed, they go — together with `media-url.ts`'s Supabase branch
and the Supabase host in `next.config.ts`, which are one decision (§4).
