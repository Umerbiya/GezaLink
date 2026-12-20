#!/usr/bin/env node
/**
 * Agent Inventory Import, Phase 0: verify, against REAL R2 buckets, the four storage behaviours the import design relies on.
 * (docs/imports/phase_0_spike.md has the questions, the local-emulator results and what this script adds.)
 *
 *   1. Cross-bucket CopyObject (private staging -> public media), with and without a leading slash in CopySource, and what
 *      happens when the two buckets have SEPARATE bucket-scoped tokens (the runbook's default setup).
 *   2. Presigned UploadPart (browser multipart), ListParts (resume), Complete, Abort.
 *   3. CORS on the private bucket for the portal origin: PUT allowed, ETag exposed, and what an EXPIRED presigned URL returns.
 *   4. Signed Content-Type enforcement on a presigned PUT.
 *
 * SAFETY. Read this before running it.
 *   - It uses its OWN variable names (R2_SPIKE_*), never R2_*, so it cannot pick up a production configuration from a loaded .env.
 *   - It refuses to run unless R2_SPIKE_CONFIRM equals the media bucket name you typed (a deliberate speed bump).
 *   - Use STAGING or DEV buckets. It writes only under `spike-<random>/` in each bucket and deletes everything it made.
 *   - It never reads or lists anything outside that prefix, and it does not change any bucket setting (CORS is only READ).
 *
 * Run (from the repo root):
 *   R2_SPIKE_ENDPOINT=https://<account>.r2.cloudflarestorage.com \
 *   R2_SPIKE_MEDIA_BUCKET=gezalink-staging-media R2_SPIKE_DOCS_BUCKET=gezalink-staging-docs \
 *   R2_SPIKE_MEDIA_KEY_ID=... R2_SPIKE_MEDIA_SECRET=... \
 *   R2_SPIKE_DOCS_KEY_ID=...  R2_SPIKE_DOCS_SECRET=...        (omit both to reuse the media token for the docs bucket)
 *   R2_SPIKE_ORIGIN=https://staging.gezalink.et  R2_SPIKE_CONFIRM=gezalink-staging-media \
 *   node infra/scripts/r2-import-spike.mjs
 */
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

// The SDK lives in packages/api (pnpm does not hoist it to the root).
const require = createRequire(path.resolve('packages/api/package.json'));
const {
  S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, CopyObjectCommand, DeleteObjectsCommand,
  CreateMultipartUploadCommand, UploadPartCommand, ListPartsCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
  GetBucketCorsCommand, GetBucketLifecycleConfigurationCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const env = (k, required = true) => {
  const v = process.env[k];
  if (required && !v) { console.error(`missing ${k}`); process.exit(2); }
  return v;
};
const ENDPOINT = env('R2_SPIKE_ENDPOINT');
const MEDIA = env('R2_SPIKE_MEDIA_BUCKET');
const DOCS = env('R2_SPIKE_DOCS_BUCKET');
const ORIGIN = env('R2_SPIKE_ORIGIN');
if (process.env.R2_SPIKE_CONFIRM !== MEDIA) { console.error(`refusing to run: set R2_SPIKE_CONFIRM=${MEDIA} to confirm that "${MEDIA}" is a staging/dev bucket`); process.exit(2); }
if (MEDIA === DOCS) { console.error('the media and docs buckets must be different buckets'); process.exit(2); }
const mediaCred = { accessKeyId: env('R2_SPIKE_MEDIA_KEY_ID'), secretAccessKey: env('R2_SPIKE_MEDIA_SECRET') };
const docsCred = process.env.R2_SPIKE_DOCS_KEY_ID
  ? { accessKeyId: env('R2_SPIKE_DOCS_KEY_ID'), secretAccessKey: env('R2_SPIKE_DOCS_SECRET') }
  : mediaCred;

// Same client options as packages/api/src/storage/r2.ts.
const client = (credentials) => new S3Client({ region: 'auto', endpoint: ENDPOINT, forcePathStyle: true, credentials });
const media = client(mediaCred);
const docs = client(docsCred);

const run = `spike-${randomBytes(4).toString('hex')}`;
const enc = (k) => k.split('/').map(encodeURIComponent).join('/');
const results = [];
const made = { [MEDIA]: [], [DOCS]: [] };
const rec = (name, status, detail = '') => { results.push({ name, status }); console.log(`${status.padEnd(12)} ${name}${detail ? '  -- ' + detail : ''}`); };
const attempt = async (name, fn) => {
  try { const d = await fn(); rec(name, 'PASS', d ?? ''); return true; }
  catch (e) { rec(name, 'FAIL', `${e.name ?? 'Error'}: ${String(e.message).slice(0, 200)}`); return false; }
};
const info = (name, detail) => rec(name, 'INFO', detail);
const put = async (c, bucket, key, body, type) => { await c.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type })); made[bucket].push(key); };

try {
  const photo = randomBytes(200_000);
  const stagedKey = `${run}/staged.jpg`;
  await put(docs, DOCS, stagedKey, photo, 'image/jpeg');

  // ---- 1. cross-bucket CopyObject -------------------------------------------------------------------------------------------
  for (const [label, source] of [['leading slash  "/bucket/key" (R2 docs form)', `/${DOCS}/${enc(stagedKey)}`], ['no slash       "bucket/key" (what copyR2Object builds)', `${DOCS}/${enc(stagedKey)}`]]) {
    const dst = `${run}/copy-${label.startsWith('leading') ? 'slash' : 'noslash'}.jpg`;
    made[MEDIA].push(dst);
    await attempt(`1. cross-bucket CopyObject signed with the MEDIA token, CopySource ${label}`, async () => {
      await media.send(new CopyObjectCommand({ Bucket: MEDIA, Key: dst, CopySource: source, MetadataDirective: 'COPY' }));
      const h = await media.send(new HeadObjectCommand({ Bucket: MEDIA, Key: dst }));
      return `copied, ${h.ContentLength} bytes, ${h.ContentType}`;
    });
  }
  info('1. reading the result', 'if both FAIL with AccessDenied/403 the media token cannot read the docs bucket: native cross-bucket copy is unavailable and the import uses read-then-write (GET docs, PUT media). That is a valid outcome, not a defect.');
  await attempt('1. read-then-write fallback (GET with the DOCS token, PUT with the MEDIA token): what the import will do if native copy is unavailable', async () => {
    const got = await docs.send(new GetObjectCommand({ Bucket: DOCS, Key: stagedKey }));
    const body = Buffer.from(await got.Body.transformToByteArray());
    const dst = `${run}/rw.jpg`;
    await put(media, MEDIA, dst, body, got.ContentType ?? 'image/jpeg');
    return `${body.length} bytes, equal=${createHash('sha256').update(body).digest('hex') === createHash('sha256').update(photo).digest('hex')}`;
  });

  // ---- 2. presigned multipart -------------------------------------------------------------------------------------------------
  const PART = 8 * 1024 * 1024;
  const video = randomBytes(PART + 1_500_000); // 2 parts: 8 MiB + 1.5 MB
  const vkey = `${run}/video.mp4`;
  let uploadId; const etags = {};
  await attempt('2. CreateMultipartUpload', async () => {
    uploadId = (await docs.send(new CreateMultipartUploadCommand({ Bucket: DOCS, Key: vkey, ContentType: 'video/mp4' }))).UploadId;
    return `uploadId ${uploadId.slice(0, 10)}...`;
  });
  made[DOCS].push(vkey);
  const presignPart = async (n) => getSignedUrl(docs, new UploadPartCommand({ Bucket: DOCS, Key: vkey, UploadId: uploadId, PartNumber: n }), { expiresIn: 900 });
  await attempt('2. presigned UploadPart: a plain PUT with an Origin header, as a browser would send (part 1)', async () => {
    const url = await presignPart(1);
    const res = await fetch(url, { method: 'PUT', headers: { Origin: ORIGIN }, body: video.subarray(0, PART) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
    etags[1] = res.headers.get('etag');
    const expose = res.headers.get('access-control-expose-headers') ?? '(none)';
    const allow = res.headers.get('access-control-allow-origin') ?? '(none)';
    return `etag=${etags[1] ? 'present' : 'ABSENT'}  CORS: allow-origin=${allow}  expose-headers=${expose}`;
  });
  await attempt('2. ListParts (the resume point: what is stored, by size)', async () => {
    const r = await docs.send(new ListPartsCommand({ Bucket: DOCS, Key: vkey, UploadId: uploadId }));
    const have = (r.Parts ?? []).map((p) => `${p.PartNumber}:${p.Size}`).join(',');
    if (!have.includes(`1:${PART}`)) throw new Error(`part 1 not listed with its size: [${have}]`);
    etags[1] = etags[1] ?? r.Parts[0].ETag; return have;
  });
  await attempt('2. last short part, then CompleteMultipartUpload using the ETags ListParts returned (no browser ETag needed)', async () => {
    const url = await presignPart(2);
    const res = await fetch(url, { method: 'PUT', body: video.subarray(PART) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const r = await docs.send(new ListPartsCommand({ Bucket: DOCS, Key: vkey, UploadId: uploadId }));
    await docs.send(new CompleteMultipartUploadCommand({ Bucket: DOCS, Key: vkey, UploadId: uploadId, MultipartUpload: { Parts: r.Parts.map((p) => ({ PartNumber: p.PartNumber, ETag: p.ETag })) } }));
    const h = await docs.send(new HeadObjectCommand({ Bucket: DOCS, Key: vkey }));
    return `size ok=${h.ContentLength === video.length}, ETag=${h.ETag} (multipart ETag is not an MD5 of the file)`;
  });
  await attempt('2. a multipart-uploaded object copied to the media bucket (read-then-write)', async () => {
    const got = await docs.send(new GetObjectCommand({ Bucket: DOCS, Key: vkey }));
    const body = Buffer.from(await got.Body.transformToByteArray());
    await put(media, MEDIA, `${run}/video-copy.mp4`, body, 'video/mp4');
    return `${body.length} bytes`;
  });
  await attempt('2. Abort: ListParts afterwards is NoSuchUpload', async () => {
    const k = `${run}/dead.mp4`;
    const c = await docs.send(new CreateMultipartUploadCommand({ Bucket: DOCS, Key: k, ContentType: 'video/mp4' }));
    await docs.send(new AbortMultipartUploadCommand({ Bucket: DOCS, Key: k, UploadId: c.UploadId }));
    try { await docs.send(new ListPartsCommand({ Bucket: DOCS, Key: k, UploadId: c.UploadId })); }
    catch (e) { if (e.name === 'NoSuchUpload' || e.$metadata?.httpStatusCode === 404) return e.name; throw e; }
    throw new Error('ListParts still works after abort');
  });

  // ---- 3. CORS on the private bucket ------------------------------------------------------------------------------------------
  await attempt('3. READ the private bucket CORS policy (read only)', async () => {
    const r = await docs.send(new GetBucketCorsCommand({ Bucket: DOCS }));
    return JSON.stringify((r.CORSRules ?? []).map((x) => ({ origins: x.AllowedOrigins, methods: x.AllowedMethods, headers: x.AllowedHeaders, expose: x.ExposeHeaders })));
  });
  await attempt(`3. preflight: OPTIONS from ${ORIGIN} for PUT with content-type`, async () => {
    const url = await getSignedUrl(docs, new PutObjectCommand({ Bucket: DOCS, Key: `${run}/cors.jpg`, ContentType: 'image/jpeg' }), { expiresIn: 300 });
    const res = await fetch(url, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } });
    const h = (n) => res.headers.get(n) ?? '(none)';
    if (!res.ok || h('access-control-allow-origin') === '(none)') throw new Error(`preflight refused: HTTP ${res.status}, allow-origin ${h('access-control-allow-origin')}`);
    if (!/PUT/i.test(h('access-control-allow-methods'))) throw new Error(`PUT not allowed: ${h('access-control-allow-methods')}`);
    return `allow-origin=${h('access-control-allow-origin')} methods=${h('access-control-allow-methods')} headers=${h('access-control-allow-headers')}`;
  });
  await attempt('3. an EXPIRED presigned URL: status and whether CORS headers are present (the browser then sees only a network error)', async () => {
    const url = await getSignedUrl(docs, new PutObjectCommand({ Bucket: DOCS, Key: `${run}/expired.jpg`, ContentType: 'image/jpeg' }), { expiresIn: 1 });
    await new Promise((r) => setTimeout(r, 2500));
    const res = await fetch(url, { method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'image/jpeg' }, body: 'x' });
    return `HTTP ${res.status}, allow-origin=${res.headers.get('access-control-allow-origin') ?? '(none)'} (client must treat a network error on PUT as "refresh the URL and retry")`;
  });

  // ---- 4. signed Content-Type ----------------------------------------------------------------------------------------------------
  await attempt('4. a presigned PUT with a signed Content-Type refuses a different Content-Type', async () => {
    const key = `${run}/ct.jpg`; made[DOCS].push(key);
    const url = await getSignedUrl(docs, new PutObjectCommand({ Bucket: DOCS, Key: key, ContentType: 'image/jpeg' }), { expiresIn: 120 });
    const bad = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: 'x' });
    const good = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: 'x' });
    if (bad.ok) throw new Error('a mismatched Content-Type was accepted: the type is NOT a control, the server must sniff what was stored');
    if (!good.ok) throw new Error(`the matching Content-Type was refused: HTTP ${good.status}`);
    return `mismatch -> HTTP ${bad.status}, match -> HTTP ${good.status}`;
  });

  // ---- 5. lifecycle of abandoned multipart uploads (read only) ---------------------------------------------------------------------
  await attempt('5. READ the private bucket lifecycle rules (abandoned multipart uploads are aborted after 7 days by default)', async () => {
    try {
      const r = await docs.send(new GetBucketLifecycleConfigurationCommand({ Bucket: DOCS }));
      return JSON.stringify((r.Rules ?? []).map((x) => ({ id: x.ID, status: x.Status, abortIncomplete: x.AbortIncompleteMultipartUpload?.DaysAfterInitiation, prefix: x.Filter?.Prefix })));
    } catch (e) { if (e.name === 'NoSuchLifecycleConfiguration' || e.$metadata?.httpStatusCode === 404) return 'no custom rule: the platform default (7 days) applies'; throw e; }
  });
} finally {
  for (const bucket of [MEDIA, DOCS]) {
    const keys = [...new Set(made[bucket])];
    if (keys.length === 0) continue;
    const c = bucket === MEDIA ? media : docs;
    try { await c.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } })); console.log(`cleanup: removed ${keys.length} object(s) from ${bucket}`); }
    catch (e) { console.error(`CLEANUP FAILED in ${bucket} (remove the ${run}/ prefix by hand): ${e.message}`); }
  }
}

const bad = results.filter((r) => r.status === 'FAIL');
console.log(`\n${results.filter((r) => r.status === 'PASS').length} passed, ${bad.length} failed, ${results.filter((r) => r.status === 'INFO').length} notes`);
process.exit(bad.length ? 1 : 0);
