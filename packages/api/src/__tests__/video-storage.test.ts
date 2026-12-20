/**
 * Video audit (dec-20): the pure rules about a stored listing video: which container its bytes are, the extension its key claims,
 * and the poster key beside it. The fixtures are shared with the Expo app's suite, so the server and the app cannot drift.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { confirmedVideoKey, isPosterKeyFor, posterKeyForVideo, VIDEO_POSTER_WINDOW_MS } from '../storage/keys';
import { containerOfVideoKey, sniffVideoContainer, VIDEO_SNIFF_BYTES } from '../storage/video-sniff';
import { MAX_VIDEO_BYTES } from '../modules/listings/media';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../../core-sdk/src/__fixtures__', name), 'utf8'));
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);

describe('sniffVideoContainer (held equal to the app\'s by video-sniff.json)', () => {
  const { cases } = fixture('video-sniff.json') as { cases: { name: string; hex: string; container: 'mp4' | 'webm' | null }[] };
  it.each(cases)('$name', ({ hex, container }) => {
    expect(sniffVideoContainer(bytes(hex))).toBe(container);
  });

  it('needs VIDEO_SNIFF_BYTES, and the fixture\'s shortest positive case is no shorter', () => {
    expect(VIDEO_SNIFF_BYTES).toBe(12);
    expect(sniffVideoContainer(new Uint8Array(VIDEO_SNIFF_BYTES - 1))).toBeNull();
    for (const c of cases.filter((x) => x.container)) expect(bytes(c.hex).length).toBeGreaterThanOrEqual(VIDEO_SNIFF_BYTES);
  });
});

describe('containerOfVideoKey', () => {
  it('reads the extension the presign signed a content type for', () => {
    expect(containerOfVideoKey('videos/l/a.webm')).toBe('webm');
    expect(containerOfVideoKey('videos/l/a.WEBM')).toBe('webm');
    expect(containerOfVideoKey('videos/l/a.mp4')).toBe('mp4');
    expect(containerOfVideoKey('videos/l/a')).toBe('mp4');
  });
});

describe('the poster beside a video (held equal to the app\'s by video-poster.json)', () => {
  const { cases } = fixture('video-poster.json') as { cases: { video_key: string; poster_key: string }[] };
  it.each(cases)('$video_key', ({ video_key, poster_key }) => {
    expect(posterKeyForVideo(video_key)).toBe(poster_key);
    expect(isPosterKeyFor(poster_key, [video_key])).toBe(true);
  });

  it('a photo is not a video\'s poster', () => {
    expect(isPosterKeyFor('listings/l1/photo.jpg', ['videos/l1/other.mp4'])).toBe(false);
  });
});

describe('the cap', () => {
  it('is 50 MB in the service, as the app and the confirm route assume', () => {
    expect(MAX_VIDEO_BYTES).toBe(50 * 1024 * 1024);
  });
});

describe('confirmedVideoKey: the key a validated upload is served from', () => {
  it('keeps the folder, the base and the extension, and adds a suffix no presigned URL was ever signed for', () => {
    const upload = 'videos/l1/1766200000-ab12cd34.mp4';
    const served = confirmedVideoKey(upload, '9f3e1c07');
    expect(served).toBe('videos/l1/1766200000-ab12cd34-9f3e1c07.mp4');
    expect(served).not.toBe(upload);
    expect(containerOfVideoKey(served)).toBe('mp4'); // the container check reads the same extension
  });

  it('works for webm, and is random when no suffix is given', () => {
    expect(confirmedVideoKey('videos/l1/a.webm', 'deadbeef')).toBe('videos/l1/a-deadbeef.webm');
    const a = confirmedVideoKey('videos/l1/a.mp4');
    const b = confirmedVideoKey('videos/l1/a.mp4');
    expect(a).toMatch(/^videos\/l1\/a-[0-9a-f]{8}\.mp4$/);
    expect(a).not.toBe(b);
  });

  it('the poster follows the served key, in the same folder rule as before (held by video-poster.json for the app)', () => {
    expect(posterKeyForVideo(confirmedVideoKey('videos/l1/1766200000-ab12cd34.mp4', '9f3e1c07'))).toBe('listings/l1/1766200000-ab12cd34-9f3e1c07.jpg');
  });
});

describe('the poster window', () => {
  it('is long enough for the app to upload straight after a slow video, and short enough to be over before anyone reviews the listing', () => {
    expect(VIDEO_POSTER_WINDOW_MS).toBeGreaterThanOrEqual(60 * 60 * 1000);
    expect(VIDEO_POSTER_WINDOW_MS).toBeLessThanOrEqual(6 * 60 * 60 * 1000);
  });
});
