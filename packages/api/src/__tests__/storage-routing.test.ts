/**
 * The public/private bucket router — Phase 4's security boundary.
 *
 * `bucketForKey()` decides whether an object is world-readable through the CDN or
 * only readable with an expiring signature. It is a pure function over a string,
 * which makes it cheap to test and easy to get wrong in a way no type checks:
 * misfile an identity document as public and the failure is that everything works,
 * forever, until someone notices the URL is unauthenticated.
 *
 * So these assertions are written as an inventory of **every prefix this codebase
 * actually writes**, read off the call sites rather than invented, with the
 * expected side stated explicitly. A new prefix that nobody adds here defaults to
 * private (asserted below), which is the safe direction.
 */

import { describe, expect, it } from 'vitest';

import { bucketForKey, isPublicKey, normaliseLegacyMediaRef, presignStorageGet, resolveStorageHref } from '../storage';
import { isPosterKeyFor, posterKeyForVideo, splitStoragePath } from '../storage/keys';
import { attachmentPrefix } from '../modules/engagement/rules';
import { evidencePrefix } from '../modules/identity/rules';

describe('bucketForKey / every prefix this codebase writes', () => {
  // Written by: modules/listings/media.ts (addMedia, requestVideoSlot), the
  // presign_photo/presign_avatar routes, owner-media.ts, submit-media.ts, and the
  // seed. All are gallery-visible or profile-visible — they must be CDN-served,
  // because `resolveMediaUrl` builds their URLs from NEXT_PUBLIC_MEDIA_CDN_BASE
  // and nothing signs them.
  it.each([
    ['listings/abc/photo.webp', 'a listing photo'],
    ['listings/uuid.webp', 'a broker photo uploaded before the listing exists'],
    ['listings/abc/1783-x.jpg', 'a video poster'],
    ['videos/abc/clip.mp4', 'a listing video'],
    ['avatars/user-id/pic.webp', 'a profile photo'],
    ['agencies/profile-id/logo.webp', 'an agency logo'],
    ['seed/demo-1.jpg', 'seeded demo imagery'],
    ['submissions/photos/uuid.jpg', 'a guest-submitted listing photo'],
  ])('%s is PUBLIC (%s)', (key) => {
    expect(bucketForKey(key)).toBe('media');
    expect(isPublicKey(key)).toBe(true);
  });

  // Written by: verifications.ts (×2), documents.ts, agreements.ts,
  // submit-media.ts, owner-verification.ts, owner-auth.ts. Every one is a legal or
  // identity document.
  //
  // Before Phase 4 all of these went into the same Supabase bucket that is now
  // fronted by a public CDN domain — and the runbook's cache rules explicitly
  // cover `/submissions/*`. That is the exposure this split exists to prevent.
  it.each([
    ['verifications/ownership/listing-id/1783_ab.pdf', 'an ownership proof'],
    ['verifications/identity/profile-id/1783_ab.pdf', 'an identity document'],
    ['identity-docs/user-id/uuid.pdf', 'an owner identity document'],
    ['agreements/agreement-id/1783_ab.jpg', 'a photographed signed agreement'],
    ['deals/documents/uuid.pdf', 'a deal document'],
    ['submissions/documents/uuid.pdf', "a guest's ownership proof"],
  ])('%s is PRIVATE (%s)', (key) => {
    expect(bucketForKey(key)).toBe('docs');
    expect(isPublicKey(key)).toBe(false);
  });

  it('puts submissions/photos and submissions/documents on OPPOSITE sides', () => {
    // The one pair of sibling prefixes with different visibility, and the reason
    // the check is prefix-exact rather than first-segment. `submit-media.ts` writes
    // both from the same function, switching on `kind`.
    expect(bucketForKey('submissions/photos/a.jpg')).toBe('media');
    expect(bucketForKey('submissions/documents/a.pdf')).toBe('docs');
  });

  it('defaults an unrecognised prefix to PRIVATE', () => {
    // The direction that matters. Getting it wrong this way means a new public
    // prefix needs a signature and someone notices in a minute; getting it wrong
    // the other way means a document is world-readable and nobody notices at all.
    for (const key of [
      'something-new/a.bin',
      'exports/report.csv',
      'a.txt',
      'VIDEOS/clip.mp4', // case-sensitive on purpose — S3 keys are
      'listing/abc.webp', // singular: a typo must not become public
    ]) {
      expect(bucketForKey(key), key).toBe('docs');
    }
  });

  it('is not fooled by a leading slash or a lookalike prefix', () => {
    expect(bucketForKey('/listings/abc.webp')).toBe('media');
    // Not `listings/` — a different prefix that merely starts with the same
    // letters must not inherit its visibility.
    expect(bucketForKey('listings-archive/abc.webp')).toBe('docs');
    expect(bucketForKey('avatars-old/abc.webp')).toBe('docs');
  });
});

describe('bucketForKey / the v2 private prefixes (S7.1)', () => {
  // The four prefixes Stages 3 to 5 added. Each holds what only its owner (and Finance or a moderator) may see, and each is read
  // only through a short-lived presigned URL: receipts (`modules/billing/payment.ts`, `actions.ts`), verification evidence
  // (`modules/identity/rules.ts` evidencePrefix), message photos (`modules/engagement/rules.ts` attachmentPrefix) and invoice PDFs
  // (`apps/api/src/jobs/render-invoice.ts` invoicePdfKey, restated here because packages/api cannot import apps/api).
  const id = '7d0c3c1e-2b8e-4b7e-9a51-0f6f2d3a4b5c';
  it.each([
    [`receipts/${id}/${id}.jpg`, 'a bank transfer receipt'],
    [`receipts/${id}/${id}.pdf`, 'a receipt uploaded as a PDF'],
    [`${evidencePrefix(id)}${id}.jpg`, 'an identity document or business licence'],
    [`${attachmentPrefix(id)}${id}.webp`, 'a photo sent in a conversation'],
    ['invoices/2026/GZ-INV-2026-000001.en.pdf', 'an English invoice PDF'],
    ['invoices/2026/GZ-INV-2026-000001.am.pdf', 'an Amharic invoice PDF'],
  ])('%s is PRIVATE (%s)', (key) => {
    expect(bucketForKey(key)).toBe('docs');
    expect(isPublicKey(key)).toBe(false);
  });

  it('no public prefix is a prefix of a private one, so no private key can be routed to the CDN bucket', () => {
    for (const key of [`receipts/x`, `verifications/x`, `messages/x`, `invoices/x`]) {
      for (const lookalike of [key, `/${key}`, `//${key}`]) expect(bucketForKey(lookalike), lookalike).toBe('docs');
    }
  });

  it('is presign-only: with no private bucket a private key resolves to nothing, never to a CDN URL', async () => {
    const saved = process.env.R2_DOCS_BUCKET;
    delete process.env.R2_DOCS_BUCKET;
    try {
      for (const key of [`receipts/${id}/a.jpg`, `${evidencePrefix(id)}a.jpg`, `${attachmentPrefix(id)}a.jpg`, 'invoices/2026/a.en.pdf']) {
        expect(await presignStorageGet(key), key).toBeNull();
        expect(await resolveStorageHref(key), key).toBeNull();
      }
    } finally {
      if (saved !== undefined) process.env.R2_DOCS_BUCKET = saved;
    }
  });

  it('never presigns a public key (the CDN serves it)', async () => {
    expect(await presignStorageGet('listings/abc/photo.webp')).toBeNull();
  });
});

describe('normaliseLegacyMediaRef', () => {
  it('passes a bare key through', () => {
    expect(normaliseLegacyMediaRef('listings/abc/x.webp')).toBe('listings/abc/x.webp');
  });

  it('strips a leading slash', () => {
    expect(normaliseLegacyMediaRef('/listings/abc/x.webp')).toBe('listings/abc/x.webp');
  });

  it('extracts the key from a legacy Supabase public URL', () => {
    // `watermarked_url` held this shape before the 2026-07-18 normalisation, and
    // legacy rows still do. The delete path has to find the object.
    expect(
      normaliseLegacyMediaRef(
        'https://abc.supabase.co/storage/v1/object/public/media/listings/abc/x.webp',
      ),
    ).toBe('listings/abc/x.webp');
  });

  it('yields empty for an absolute URL that owns no object of ours', () => {
    // The 97 Unsplash seed URLs. Returning '' (which callers drop) rather than the
    // whole URL is what stops `media-reconcile` reporting all 97 as broken and the
    // delete path trying to remove `https://images.unsplash.com/...` as a key.
    expect(normaliseLegacyMediaRef('https://images.unsplash.com/photo-123')).toBe('');
    expect(normaliseLegacyMediaRef('https://example.com/a.jpg')).toBe('');
  });

  it('yields empty for an unparseable absolute URL', () => {
    expect(normaliseLegacyMediaRef('https://[not a url')).toBe('');
  });
});

describe('poster keys', () => {
  it('derives the poster from the video key', () => {
    // The convention in docs/r2-migration-runbook.md: a poster is a sibling JPEG
    // under `listings/`, with no listing_media row of its own.
    expect(posterKeyForVideo('videos/abc/1783-x.mp4')).toBe('listings/abc/1783-x.jpg');
    expect(posterKeyForVideo('videos/abc/1783-x.webm')).toBe('listings/abc/1783-x.jpg');
    expect(posterKeyForVideo('videos/abc/1783-x.MOV')).toBe('listings/abc/1783-x.jpg');
  });

  it('lands the poster on the PUBLIC side', () => {
    // It has to: the gallery renders it through the CDN like any other image.
    expect(bucketForKey(posterKeyForVideo('videos/abc/x.mp4'))).toBe('media');
  });

  it('recognises a poster as referenced by its video', () => {
    // The runbook's explicit warning: "A future R2-side reconcile must treat
    // `listings/**.jpg` whose base name matches a `videos/**` object as
    // referenced, or it will delete posters." This is the check that honours it.
    const videos = ['videos/abc/1783-x.mp4', 'videos/def/1784-y.webm'];
    expect(isPosterKeyFor('listings/abc/1783-x.jpg', videos)).toBe(true);
    expect(isPosterKeyFor('listings/def/1784-y.jpg', videos)).toBe(true);
  });

  it('does not mistake an ordinary photo for a poster', () => {
    // A false positive here is a leak of a different kind: an orphaned photo that
    // the reconcile never cleans up.
    const videos = ['videos/abc/1783-x.mp4'];
    expect(isPosterKeyFor('listings/abc/unrelated.jpg', videos)).toBe(false);
    expect(isPosterKeyFor('listings/abc/1783-x.webp', videos)).toBe(false);
    expect(isPosterKeyFor('videos/abc/1783-x.mp4', videos)).toBe(false);
    expect(isPosterKeyFor('listings/abc/1783-x.jpg', [])).toBe(false);
  });
});

describe('splitStoragePath', () => {
  it('splits on the last slash', () => {
    expect(splitStoragePath('listings/abc/def.jpg')).toEqual({
      folder: 'listings/abc',
      fileName: 'def.jpg',
    });
  });

  it('handles a key with no folder', () => {
    expect(splitStoragePath('def.jpg')).toEqual({ folder: '', fileName: 'def.jpg' });
  });
});
