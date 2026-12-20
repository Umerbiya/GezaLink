import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { posterUrlFor } from '@/lib/video-poster';

const fixture = JSON.parse(
  readFileSync(join(__dirname, '../../../packages/core-sdk/src/__fixtures__/video-poster.json'), 'utf8'),
) as { cases: { video_key: string; poster_key: string }[] };

describe('posterUrlFor', () => {
  const cdn = 'https://cdn.example.test/';

  it.each(fixture.cases)('derives the uploaded poster of $video_key', ({ video_key, poster_key }) => {
    expect(posterUrlFor(`${cdn}${video_key}`)).toBe(`${cdn}${poster_key}`);
  });

  it('keeps working when the URL carries a query string', () => {
    expect(posterUrlFor(`${cdn}videos/l1/a.mp4?v=3`)).toBe(`${cdn}listings/l1/a.jpg`);
  });

  it('has no poster for no video', () => {
    expect(posterUrlFor(null)).toBeNull();
    expect(posterUrlFor(undefined)).toBeNull();
    expect(posterUrlFor('')).toBeNull();
  });
});
