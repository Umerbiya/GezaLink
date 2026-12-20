import { describe, expect, it } from 'vitest';

import { chooseVideoPoster, videoFrameSrc, videoMimeType } from './video';

describe('videoMimeType', () => {
  it.each([
    ['https://cdn.test/videos/l/a.mp4', 'video/mp4'],
    ['https://cdn.test/videos/l/a.MP4', 'video/mp4'],
    ['https://cdn.test/videos/l/a.webm', 'video/webm'],
    ['https://cdn.test/videos/l/a.mov', 'video/quicktime'],
    ['https://cdn.test/videos/l/a.mp4?v=2#t=1', 'video/mp4'],
  ])('%s is %s', (url, type) => expect(videoMimeType(url)).toBe(type));

  it('is undefined for an unknown extension, so the attribute is left off', () => {
    expect(videoMimeType('https://cdn.test/videos/l/a.bin')).toBeUndefined();
  });
});

describe('videoFrameSrc', () => {
  it('asks for a frame a fraction of a second in, so there is no black cover', () => {
    expect(videoFrameSrc('https://cdn.test/a.mp4')).toBe('https://cdn.test/a.mp4#t=0.1');
  });
  it('leaves a URL that already has a fragment alone', () => {
    expect(videoFrameSrc('https://cdn.test/a.mp4#t=5')).toBe('https://cdn.test/a.mp4#t=5');
  });
});

describe('chooseVideoPoster', () => {
  it('uses the poster the app uploaded', () => {
    expect(chooseVideoPoster('https://cdn.test/listings/l/a.jpg', false, 'https://cdn.test/listings/l/photo.webp')).toBe('https://cdn.test/listings/l/a.jpg');
  });
  it('falls back to the first photo when the uploaded poster did not load', () => {
    expect(chooseVideoPoster('https://cdn.test/listings/l/a.jpg', true, 'https://cdn.test/listings/l/photo.webp')).toBe('https://cdn.test/listings/l/photo.webp');
  });
  it('falls back to the first photo when there is no uploaded poster (an old video, or an upload that was cut short)', () => {
    expect(chooseVideoPoster(null, false, 'https://cdn.test/listings/l/photo.webp')).toBe('https://cdn.test/listings/l/photo.webp');
    expect(chooseVideoPoster(undefined, false, 'https://cdn.test/listings/l/photo.webp')).toBe('https://cdn.test/listings/l/photo.webp');
  });
  it('is null with neither, so the caller paints a frame of the video itself', () => {
    expect(chooseVideoPoster(null, false, null)).toBeNull();
    expect(chooseVideoPoster('https://cdn.test/a.jpg', true, undefined)).toBeNull();
  });
});
