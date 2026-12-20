/**
 * The listing gallery rendered to static HTML (video audit, dec-20). Not a browser: it proves what the server sends for a listing
 * with and without a video: the video is the first tile, it names the uploaded poster, falls back to the first photo, and a
 * listing with no video shows no video tile at all. The inline player, the lightbox, loading and error states mount after
 * hydration and are NOT covered here (the pure parts are in `lib/video.test.ts`; playback needs a real browser).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => `${key}${values ? JSON.stringify(values) : ''}`,
}));
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => createElement('img', { src, alt, 'data-testid': 'img' }),
}));

import { ListingGallery } from './listing-gallery';

const CDN = 'https://cdn.gezalink.test';
const photos = [`${CDN}/listings/l1/p1.webp`, `${CDN}/listings/l1/p2.webp`];
const video = `${CDN}/videos/l1/1766200000-ab12cd34.mp4`;
const poster = `${CDN}/listings/l1/1766200000-ab12cd34.jpg`;
const render = (props: { images: string[]; video?: string | null; videoPoster?: string | null }) =>
  renderToStaticMarkup(createElement(ListingGallery, { alt: 'Bright flat', ...props }));

describe('ListingGallery with a video (the markup the server sends, before the browser takes over)', () => {
  it('shows the video as the first tile, under the play badge, with the uploaded poster as its cover', () => {
    const html = render({ images: photos, video, videoPoster: poster });
    expect(html).toContain('playVideoTour');
    expect(html).toContain(`<img src="${poster}"`);
    expect(html).not.toContain(`<img src="${photos[0]}"`); // the first tile is the video, not the first photo
  });

  it('preloads the poster, the first thing a visitor sees', () => {
    expect(render({ images: photos, video, videoPoster: poster })).toContain(`<link rel="preload" as="image" href="${poster}"/>`);
  });

  it('uses the first photo as the cover when the video has no uploaded poster', () => {
    const html = render({ images: photos, video, videoPoster: null });
    expect(html).toContain('playVideoTour');
    expect(html).toContain(`<img src="${photos[0]}"`);
  });

  it('paints a frame of the video itself when there is neither a poster nor a photo', () => {
    const html = render({ images: [], video, videoPoster: null });
    expect(html).toContain(`<video src="${video}#t=0.1"`);
  });

  it('loads no video file on the server render: the player mounts in the browser, on the visitor\'s tap', () => {
    const html = render({ images: photos, video, videoPoster: poster });
    expect(html).not.toContain('<source');
    expect(html).not.toContain('autoplay');
  });
});

describe('ListingGallery without a video', () => {
  it('has no video tile, player or play badge', () => {
    const html = render({ images: photos });
    expect(html).not.toContain('<video');
    expect(html).not.toContain('playVideoTour');
    expect(html).toContain(photos[0]);
  });

  it('a poster alone does not make a video', () => {
    expect(render({ images: photos, video: null, videoPoster: poster })).not.toContain('<video');
  });
});
