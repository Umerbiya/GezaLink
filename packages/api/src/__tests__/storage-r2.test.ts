/**
 * The storage layer against a real R2 bucket — Phase 4's §4.5 exit criteria.
 *
 * Skips itself without `R2_ENDPOINT` etc., so a laptop with no credentials still
 * runs the rest of the suite; `infra/scripts/verify-phase4.sh` runs it with them
 * set and asserts the skip count, so the skip cannot hide a regression from the
 * gate. (The same arrangement as Phase 3's claim-isolation suite, for the same
 * reason.)
 *
 * Everything written here lives under a `seed/__phase4-test__/` prefix and is
 * deleted in `afterAll`. `seed/` rather than `listings/` deliberately: the orphan
 * sweep in `cron/media-reconcile.ts` excludes `seed/`, so a test object left behind
 * by a crashed run cannot be mistaken for a real orphan — and cannot be reaped
 * while a slow test is still using it.
 */

import { afterAll, describe, expect, it } from 'vitest';

import {
  bucketForKey,
  deleteStorageObjects,
  getStorageObject,
  presignStorageGet,
  presignStoragePut,
  putStorageObject,
  storageObjectExists,
} from '../storage';
import { isDocsBucketConfigured, isR2Enabled } from '../storage/r2';

const hasR2 = isR2Enabled();
const describeR2 = hasR2 ? describe : describe.skip;

const PREFIX = 'seed/__phase4-test__';
const written: string[] = [];

function key(name: string): string {
  const k = `${PREFIX}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name}`;
  written.push(k);
  return k;
}

afterAll(async () => {
  if (hasR2 && written.length > 0) await deleteStorageObjects(written);
});

describeR2('storage / public media round trip (needs R2 config)', () => {
  it('stores, confirms, reads back and deletes an object', async () => {
    const k = key('round-trip.txt');
    expect(bucketForKey(k)).toBe('media');

    // Not present before.
    expect(await storageObjectExists(k)).toBe(false);

    const body = Buffer.from('phase 4 round trip');
    await putStorageObject(k, body, 'text/plain');

    // HeadObject — the replacement for Supabase's list()+exact-name-match. One
    // request, and accurate: `list`'s `search` was a substring filter, which is why
    // the old implementation needed a second check.
    expect(await storageObjectExists(k)).toBe(true);

    const read = await getStorageObject(k);
    expect(read).not.toBeNull();
    expect(read!.body.toString()).toBe('phase 4 round trip');

    await deleteStorageObjects([k]);
    expect(await storageObjectExists(k)).toBe(false);
  });

  it('returns false for a key that was never written', async () => {
    expect(await storageObjectExists(`${PREFIX}/definitely-not-here.bin`)).toBe(false);
  });

  it('fails CLOSED when the bucket is misconfigured', async () => {
    // The contract `verifications.ts` depends on: `approveOwnershipVerification`
    // refuses to approve when this returns false, so an error that returned `true`
    // would let an unverifiable ownership document through — the §6.4
    // legal-integrity case named in storage.ts's own comment.
    const saved = process.env.R2_ENDPOINT;
    try {
      process.env.R2_ENDPOINT = '';
      expect(await storageObjectExists('listings/whatever.webp')).toBe(false);
    } finally {
      process.env.R2_ENDPOINT = saved;
    }
  });

  it('presigns a PUT that actually accepts the upload', async () => {
    const k = key('presigned.txt');
    const url = await presignStoragePut(k, 'text/plain', 300);

    // A presigned URL that is syntactically valid but rejected on use is the
    // failure mode worth catching — so this uses it rather than inspecting it.
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: 'uploaded via presigned url',
    });
    expect(res.status, await res.text().catch(() => '')).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);

    expect(await storageObjectExists(k)).toBe(true);
    const read = await getStorageObject(k);
    expect(read!.body.toString()).toBe('uploaded via presigned url');
  });

  it('signs a PUT for exactly one key, not a prefix', async () => {
    // The property that makes a server-minted key meaningful: if a signature
    // covered the prefix, minting the key server-side would buy nothing, because
    // the client could retarget it.
    const signed = key('signed-target.txt');
    const url = await presignStoragePut(signed, 'text/plain', 300);

    const elsewhere = url.replace('signed-target.txt', 'somewhere-else.txt');
    const res = await fetch(elsewhere, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: 'should be refused',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('does NOT presign a GET for a public key', async () => {
    // Listing photos are read through the CDN. A signed URL for one would be
    // slower (uncacheable), expire mid-session, and differ from the URL every
    // other surface uses for the same object — which is exactly what
    // the old owner-media upload used to do.
    expect(await presignStorageGet('listings/abc/photo.webp')).toBeNull();
    expect(await presignStorageGet('avatars/u/pic.webp')).toBeNull();
    expect(await presignStorageGet('')).toBeNull();
  });

  it('refuses to store a document when there is no private bucket', async () => {
    // The whole point of the split: a missing `R2_DOCS_BUCKET` must fail loudly,
    // never fall back to the CDN-served bucket. This is the assertion that stops a
    // future "just use the media bucket" convenience fix.
    const saved = process.env.R2_DOCS_BUCKET;
    try {
      delete process.env.R2_DOCS_BUCKET;
      await expect(
        putStorageObject('verifications/ownership/x/doc.pdf', Buffer.from('x'), 'application/pdf'),
      ).rejects.toThrow(/private bucket is not configured|never written to the public media bucket/i);
    } finally {
      if (saved) process.env.R2_DOCS_BUCKET = saved;
    }
  });
});

/**
 * The private bucket. Skipped until `R2_DOCS_BUCKET` exists — see
 * `docs/api/phase-4-findings.md` §5: the R2 API token in use is scoped to
 * `gezalink-media`, so `gezalink-docs` has to be created in the Cloudflare
 * dashboard (runbook Phase 1, step 4) before this can run.
 */
describe.skipIf(!isDocsBucketConfigured())('storage / private documents (needs R2_DOCS_BUCKET)', () => {
  const docKeys: string[] = [];
  afterAll(async () => {
    if (docKeys.length > 0) await deleteStorageObjects(docKeys);
  });

  it('stores a document and reads it back only with a signature', async () => {
    const k = `verifications/ownership/__phase4-test__/${Date.now()}.pdf`;
    docKeys.push(k);
    expect(bucketForKey(k)).toBe('docs');

    await putStorageObject(k, Buffer.from('%PDF-1.4 test'), 'application/pdf');
    expect(await storageObjectExists(k)).toBe(true);

    const signed = await presignStorageGet(k, 60);
    expect(signed).not.toBeNull();

    const withSig = await fetch(signed!);
    expect(withSig.status).toBe(200);
    expect(await withSig.text()).toContain('%PDF-1.4');

    // The same URL without its query string is the unsigned request. It must fail:
    // that is what "private" means here.
    const unsigned = await fetch(signed!.split('?')[0]);
    expect(unsigned.status).toBeGreaterThanOrEqual(400);
  });

  it('presigns a document GET that expires', async () => {
    const k = `verifications/identity/__phase4-test__/${Date.now()}.pdf`;
    docKeys.push(k);
    await putStorageObject(k, Buffer.from('%PDF-1.4 expiring'), 'application/pdf');

    // One second, then wait it out. Signed URLs that never expire are a
    // credential; §4.5 asks specifically that these expire.
    const signed = await presignStorageGet(k, 1);
    expect(signed).not.toBeNull();
    await new Promise((r) => setTimeout(r, 2500));
    const res = await fetch(signed!);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
