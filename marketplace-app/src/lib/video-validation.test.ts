import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  MAX_VIDEO_BYTES,
  containerToContentType,
  sniffVideoContainer,
  validateVideoFile,
} from '@/lib/video-validation';

const MP4_HEADER = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
]);
const WEBM_HEADER = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

describe('sniffVideoContainer', () => {
  it('detects MP4 via the ftyp box', () => {
    expect(sniffVideoContainer(MP4_HEADER)).toBe('mp4');
  });
  it('detects WebM via the EBML header', () => {
    expect(sniffVideoContainer(WEBM_HEADER)).toBe('webm');
  });
  it('rejects a renamed non-video file (JPEG magic bytes)', () => {
    expect(sniffVideoContainer(JPEG_HEADER)).toBeNull();
  });
  it('rejects a truncated header', () => {
    expect(sniffVideoContainer(new Uint8Array([0x00, 0x00]))).toBeNull();
  });
});

describe('validateVideoFile', () => {
  it('accepts a valid MP4 under the size cap', () => {
    expect(validateVideoFile(MP4_HEADER, 10 * 1024 * 1024)).toEqual({ ok: true, container: 'mp4' });
  });
  it('rejects a file over the 50MB cap even with a valid container', () => {
    expect(validateVideoFile(MP4_HEADER, MAX_VIDEO_BYTES + 1)).toEqual({
      ok: false,
      error: 'file_too_large',
    });
  });
  it('rejects a zero-byte file', () => {
    expect(validateVideoFile(MP4_HEADER, 0)).toEqual({ ok: false, error: 'file_too_large' });
  });
  it('rejects an unsupported container regardless of size', () => {
    expect(validateVideoFile(JPEG_HEADER, 1024)).toEqual({ ok: false, error: 'unsupported_format' });
  });
  it('checks the size boundary exactly at the cap', () => {
    // A file at exactly the cap is allowed; one byte over is not.
    expect(validateVideoFile(WEBM_HEADER, MAX_VIDEO_BYTES).ok).toBe(true);
    expect(validateVideoFile(WEBM_HEADER, MAX_VIDEO_BYTES + 1).ok).toBe(false);
  });
});

describe('containerToContentType', () => {
  it('maps containers to their MIME type', () => {
    expect(containerToContentType('mp4')).toBe('video/mp4');
    expect(containerToContentType('webm')).toBe('video/webm');
  });
});

describe('sniffVideoContainer: the cases the server holds equal (video-sniff.json)', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../packages/core-sdk/src/__fixtures__/video-sniff.json'), 'utf8'),
  ) as { cases: { name: string; hex: string; container: 'mp4' | 'webm' | null }[] };

  it.each(fixture.cases)('$name', ({ hex, container }) => {
    const bytes = Uint8Array.from(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
    expect(sniffVideoContainer(bytes)).toBe(container);
  });
});
