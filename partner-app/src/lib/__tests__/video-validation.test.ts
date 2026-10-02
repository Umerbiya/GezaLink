/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_VIDEO_BYTES,
  containerToContentType,
  sniffVideoContainer,
  validateVideoFile,
} from '../video-validation';

const MP4_HEADER = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
]);
const WEBM_HEADER = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('sniffVideoContainer detects MP4 via the ftyp box', () => {
  assert.equal(sniffVideoContainer(MP4_HEADER), 'mp4');
});

test('sniffVideoContainer detects WebM via the EBML header', () => {
  assert.equal(sniffVideoContainer(WEBM_HEADER), 'webm');
});

test('sniffVideoContainer rejects a renamed non-video file (JPEG magic bytes)', () => {
  assert.equal(sniffVideoContainer(JPEG_HEADER), null);
});

test('sniffVideoContainer rejects a truncated header', () => {
  assert.equal(sniffVideoContainer(new Uint8Array([0x00, 0x00])), null);
});

test('validateVideoFile accepts a valid MP4 under the size cap', () => {
  const result = validateVideoFile(MP4_HEADER, 10 * 1024 * 1024);
  assert.deepEqual(result, { ok: true, container: 'mp4' });
});

test('validateVideoFile rejects a file over the 50MB cap even with a valid container', () => {
  const result = validateVideoFile(MP4_HEADER, MAX_VIDEO_BYTES + 1);
  assert.deepEqual(result, { ok: false, error: 'file_too_large' });
});

test('validateVideoFile rejects a zero-byte file', () => {
  const result = validateVideoFile(MP4_HEADER, 0);
  assert.deepEqual(result, { ok: false, error: 'file_too_large' });
});

test('validateVideoFile rejects an unsupported container regardless of size', () => {
  const result = validateVideoFile(JPEG_HEADER, 1024);
  assert.deepEqual(result, { ok: false, error: 'unsupported_format' });
});

test('validateVideoFile checks size before format — size_bytes still trusted from the caller, not re-derived', () => {
  // A file at exactly the cap is allowed; one byte over is not.
  assert.equal(validateVideoFile(WEBM_HEADER, MAX_VIDEO_BYTES).ok, true);
  assert.equal(validateVideoFile(WEBM_HEADER, MAX_VIDEO_BYTES + 1).ok, false);
});

test('containerToContentType maps containers to their MIME type', () => {
  assert.equal(containerToContentType('mp4'), 'video/mp4');
  assert.equal(containerToContentType('webm'), 'video/webm');
});
