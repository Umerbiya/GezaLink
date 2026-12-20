import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from './limits';
import { isCoverName, matchMediaFiles, naturalCompare } from './media-match';

const f = (path: string, size = 1000) => ({ path, size });
const REFS = ['A-101', 'B 7', 'C'];

describe('matchMediaFiles', () => {
  it('a folder per reference, at any depth, case-insensitively; photos keep their natural order', () => {
    const m = matchMediaFiles(
      [f('Batch/a-101/photos/10.jpg'), f('Batch/a-101/photos/2.jpg'), f('Batch/a-101/photos/1.JPG'), f('B 7/front.png'), f('B 7/tour.mp4')],
      REFS,
    );
    expect(m.byRef.get('A-101')!.map((x) => [x.file_name, x.position])).toEqual([['1.JPG', 0], ['2.jpg', 1], ['10.jpg', 2]]);
    expect(m.byRef.get('A-101')![0]).toMatchObject({ content_type: 'image/jpeg', kind: 'image', is_cover: false });
    expect(m.byRef.get('B 7')!.map((x) => x.kind)).toEqual(['image', 'video']);
    expect(m.byRef.get('B 7')![1]).toMatchObject({ content_type: 'video/mp4', position: 0 });
    expect(m.refsWithoutMedia).toEqual(['C']);
    expect(m.skipped).toEqual([]);
  });

  it('a file at the top with the reference as its prefix; the longest reference wins; a bare prefix of a longer word does not match', () => {
    const m = matchMediaFiles([f('A-101_02.jpg'), f('A-101 - 01.jpg'), f('A-1010.jpg'), f('Cat.jpg')], ['A-10', 'A-101', 'C']);
    expect(m.byRef.get('A-101')!.map((x) => x.file_name)).toEqual(['A-101 - 01.jpg', 'A-101_02.jpg']);
    expect(m.skipped.map((s) => [s.path, s.problem])).toEqual([['A-1010.jpg', 'no_matching_reference'], ['Cat.jpg', 'no_matching_reference']]);
  });

  it('the cover: a file called cover, main or primary, only the first; the others keep their place', () => {
    const m = matchMediaFiles([f('C/01.jpg'), f('C/02_cover.jpg'), f('C/cover.jpg'), f('C/main.jpg')], REFS);
    const c = m.byRef.get('C')!;
    expect(c.map((x) => [x.file_name, x.is_cover])).toEqual([['01.jpg', false], ['02_cover.jpg', true], ['cover.jpg', false], ['main.jpg', false]]);
    expect(isCoverName('cover')).toBe(true);
    expect(isCoverName('front_cover')).toBe(true);
    expect(isCoverName('discover')).toBe(false);
    expect(isCoverName('recovery')).toBe(false);
  });

  it('junk is ignored without a word; unsupported, HEIC, empty and oversize files are skipped with a reason', () => {
    const m = matchMediaFiles(
      [f('C/.DS_Store'), f('__MACOSX/C/._01.jpg'), f('C/Thumbs.db'), f('C/notes.pdf'), f('C/IMG.HEIC'), f('C/empty.jpg', 0), f('C/big.jpg', IMPORT_LIMITS.maxPhotoBytes + 1),
        f('C/big.mp4', IMPORT_LIMITS.maxVideoBytes + 1), f('C/ok.jpg'), f('C/edge.jpg', IMPORT_LIMITS.maxPhotoBytes)],
      REFS,
    );
    expect(m.skipped.map((s) => [s.path, s.problem])).toEqual([
      ['C/notes.pdf', 'unsupported_type'], ['C/IMG.HEIC', 'unsupported_heic'], ['C/empty.jpg', 'empty_file'], ['C/big.jpg', 'file_too_large'], ['C/big.mp4', 'file_too_large'],
    ]);
    expect(m.byRef.get('C')!.map((x) => x.file_name)).toEqual(['edge.jpg', 'ok.jpg']);
  });

  it('at most 20 photos and one video a listing; the same file name twice is kept once', () => {
    const photos = Array.from({ length: 22 }, (_, i) => f(`C/${String(i + 1).padStart(2, '0')}.jpg`));
    const m = matchMediaFiles([...photos, f('C/a.mp4'), f('C/b.webm'), f('C/sub/01.jpg')], REFS);
    const c = m.byRef.get('C')!;
    expect(c.filter((x) => x.kind === 'image')).toHaveLength(20);
    expect(c.filter((x) => x.kind === 'video').map((x) => x.file_name)).toEqual(['a.mp4']);
    const reasons = Object.fromEntries(m.skipped.map((s) => [s.path, s.problem]));
    expect(reasons).toMatchObject({ 'C/21.jpg': 'too_many_photos', 'C/22.jpg': 'too_many_photos', 'C/b.webm': 'too_many_videos', 'C/sub/01.jpg': 'duplicate_file_name' });
  });

  it('Windows paths work; a file at the root with no reference is reported', () => {
    const m = matchMediaFiles([f('Photos\\C\\1.jpg'), f('loose.jpg')], REFS);
    expect(m.byRef.get('C')).toHaveLength(1);
    expect(m.skipped).toEqual([{ path: 'loose.jpg', size: 1000, problem: 'no_matching_reference' }]);
  });

  it('natural order', () => {
    expect(['10', '2', '1', 'b', 'A'].sort(naturalCompare)).toEqual(['1', '2', '10', 'A', 'b']);
  });
});
