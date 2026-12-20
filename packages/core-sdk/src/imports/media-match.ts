/**
 * Matches the files of a picked folder or an opened ZIP to the sheet's listings, by path. Pure: it sees only names and sizes, so it runs in the
 * browser before a byte is uploaded, and the same function is what a test pins.
 *
 * The convention (stated on the template's Instructions sheet): one folder per `external_ref`, anywhere in the tree, named exactly like the
 * reference (case does not matter): `A-101/01.jpg`, `Bole batch/A-101/photos/cover.jpg`. A file at the top with the reference as a prefix
 * (`A-101_02.jpg`, `A-101 - 02.jpg`) is accepted too. The photos keep the order of their names (natural order: 2 before 10); a photo called
 * `cover` (or starting or ending with it) is the cover. One video per listing.
 *
 * Nothing here decides what is allowed to attach: SQL (`_import_media_declare`, `_import_attach_media`) holds the same limits and has the last word.
 */
import { IMPORT_LIMITS } from './limits';

export interface PickedFile {
  /** Path inside the picked folder or ZIP, as the browser gives it (`webkitRelativePath`) or the ZIP lists it. */
  path: string;
  size: number;
}

export type MediaProblem =
  | 'no_matching_reference'
  | 'unsupported_type'
  | 'unsupported_heic'
  | 'empty_file'
  | 'file_too_large'
  | 'too_many_photos'
  | 'too_many_videos'
  | 'duplicate_file_name';

export interface MatchedFile {
  path: string;
  /** The file's own name, which is what the server's `_import_media_declare` keys the resume on. */
  file_name: string;
  size: number;
  kind: 'image' | 'video';
  content_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/webm';
  position: number;
  is_cover: boolean;
}

export interface UnmatchedFile {
  path: string;
  size: number;
  problem: MediaProblem;
}

export interface MediaMatch {
  /** Keyed by the sheet's reference exactly as the sheet spells it. */
  byRef: Map<string, MatchedFile[]>;
  /** Files that will not be uploaded, each with the reason. */
  skipped: UnmatchedFile[];
  /** Sheet references that no file matched (a listing without photos is allowed, but worth showing). */
  refsWithoutMedia: string[];
}

const TYPES: Record<string, { type: MatchedFile['content_type']; kind: 'image' | 'video' }> = {
  jpg: { type: 'image/jpeg', kind: 'image' },
  jpeg: { type: 'image/jpeg', kind: 'image' },
  png: { type: 'image/png', kind: 'image' },
  webp: { type: 'image/webp', kind: 'image' },
  mp4: { type: 'video/mp4', kind: 'video' },
  webm: { type: 'video/webm', kind: 'video' },
};

const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** 2 sorts before 10, case does not matter. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

function isJunk(segments: string[]): boolean {
  const name = segments[segments.length - 1]!.toLowerCase();
  return segments.some((s) => s === '__MACOSX') || JUNK_NAMES.has(name) || name.startsWith('._') || name.startsWith('.');
}

function splitName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf('.');
  return i <= 0 ? { stem: name, ext: '' } : { stem: name.slice(0, i), ext: name.slice(i + 1).toLowerCase() };
}

export function isCoverName(stem: string): boolean {
  return /^(cover|main|primary)([\s._-]|$)/i.test(stem) || /([\s._-])(cover|main|primary)$/i.test(stem);
}

export function matchMediaFiles(files: readonly PickedFile[], refs: readonly string[]): MediaMatch {
  const refByFold = new Map(refs.map((r) => [fold(r), r] as const));
  const sortedRefFolds = [...refByFold.keys()].sort((a, b) => b.length - a.length);
  const skipped: UnmatchedFile[] = [];
  const buckets = new Map<string, { file: PickedFile; name: string; stem: string; ext: string }[]>();

  for (const f of files) {
    const segments = f.path.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');
    if (segments.length === 0 || isJunk(segments)) continue;
    const name = segments[segments.length - 1]!;
    const { stem, ext } = splitName(name);

    // the nearest folder named like a reference wins, then a file-name prefix
    let ref: string | undefined;
    for (let i = segments.length - 2; i >= 0 && !ref; i--) ref = refByFold.get(fold(segments[i]!));
    if (!ref) {
      const s = fold(stem);
      const p = sortedRefFolds.find((r) => s.startsWith(r) && /^[\s._-]/.test(s.slice(r.length)));
      if (p) ref = refByFold.get(p);
    }
    if (!ref) {
      skipped.push({ path: f.path, size: f.size, problem: 'no_matching_reference' });
      continue;
    }
    if (ext === 'heic' || ext === 'heif') {
      skipped.push({ path: f.path, size: f.size, problem: 'unsupported_heic' });
      continue;
    }
    const t = TYPES[ext];
    if (!t) {
      skipped.push({ path: f.path, size: f.size, problem: 'unsupported_type' });
      continue;
    }
    if (f.size <= 0) {
      skipped.push({ path: f.path, size: f.size, problem: 'empty_file' });
      continue;
    }
    if (f.size > (t.kind === 'image' ? IMPORT_LIMITS.maxPhotoBytes : IMPORT_LIMITS.maxVideoBytes)) {
      skipped.push({ path: f.path, size: f.size, problem: 'file_too_large' });
      continue;
    }
    const list = buckets.get(ref) ?? [];
    list.push({ file: f, name, stem, ext });
    buckets.set(ref, list);
  }

  const byRef = new Map<string, MatchedFile[]>();
  for (const [ref, list] of buckets) {
    list.sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.file.path, b.file.path));
    const seen = new Set<string>();
    const out: MatchedFile[] = [];
    let photos = 0;
    let videos = 0;
    let hasCover: boolean = false;
    for (const it of list) {
      const key = it.name.toLowerCase();
      if (seen.has(key)) {
        skipped.push({ path: it.file.path, size: it.file.size, problem: 'duplicate_file_name' });
        continue;
      }
      seen.add(key);
      const t = TYPES[it.ext]!;
      if (t.kind === 'video') {
        if (videos >= 1) {
          skipped.push({ path: it.file.path, size: it.file.size, problem: 'too_many_videos' });
          continue;
        }
        videos++;
        out.push({ path: it.file.path, file_name: it.name, size: it.file.size, kind: 'video', content_type: t.type, position: 0, is_cover: false });
        continue;
      }
      if (photos >= IMPORT_LIMITS.maxPhotosPerRow) {
        skipped.push({ path: it.file.path, size: it.file.size, problem: 'too_many_photos' });
        continue;
      }
      const isCover: boolean = !hasCover && isCoverName(it.stem);
      hasCover = hasCover || isCover;
      out.push({ path: it.file.path, file_name: it.name, size: it.file.size, kind: 'image', content_type: t.type, position: photos, is_cover: isCover });
      photos++;
    }
    byRef.set(ref, out);
  }
  return { byRef, skipped, refsWithoutMedia: refs.filter((r) => !byRef.has(r)) };
}
