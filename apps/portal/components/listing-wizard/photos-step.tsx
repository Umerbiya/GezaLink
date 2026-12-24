'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, ImagePlus, Star, Trash2 } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import {
  deleteListingMediaAction, setListingMediaOrderAction, setListingPrimaryMediaAction, uploadListingPhotoAction,
} from '@Gezalink/api/modules/listings/actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { dropBefore, LIMITS, MAX_PHOTO_BYTES, moveId, PHOTO_TYPES, photoHint, type PhotoHint } from '@/lib/listing-wizard';
import { cn } from '@/lib/utils';

export interface PhotoItem {
  id: string;
  storage_url: string;
  is_primary: boolean;
  sort_order: number;
}

/** The pixel size of a picked file, or `null` when the browser cannot decode it (the server still checks the bytes). */
async function measure(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bmp = await createImageBitmap(file);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return null;
  }
}

export function PhotosStep({
  listingId,
  photos,
  onChange,
  disabled,
}: {
  listingId: string | null;
  photos: PhotoItem[];
  onChange: (next: PhotoItem[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('wizard.photos');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [hints, setHints] = useState<Record<string, PhotoHint>>({});
  const [dragging, setDragging] = useState<string | null>(null);

  if (!listingId) return <Alert><AlertDescription>{t('needDraft')}</AlertDescription></Alert>;

  const upload = async (files: File[]) => {
    const notes: string[] = [];
    let current = photos;
    for (const file of files) {
      if (current.length >= LIMITS.maxPhotos) { notes.push(t('tooMany', { max: LIMITS.maxPhotos })); break; }
      if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) { notes.push(t('badType', { name: file.name })); continue; }
      if (file.size > MAX_PHOTO_BYTES) { notes.push(t('tooBig', { name: file.name })); continue; }
      setBusy(file.name);
      const size = await measure(file);
      const body = new FormData();
      body.set('listing_id', listingId);
      body.set('file', file);
      // A dropped connection rejects instead of answering: without this the button stayed "Uploading" with no message.
      const res = await uploadListingPhotoAction(body).catch(() => null);
      if (!res || res.error) { notes.push(t('failed', { name: file.name })); continue; }
      current = [...current, { id: res.data.id, storage_url: res.data.storage_url, is_primary: res.data.is_primary, sort_order: res.data.sort_order }];
      onChange(current);
      if (size) {
        const hint = photoHint(size.width, size.height);
        if (hint) setHints((h) => ({ ...h, [res.data.id]: hint }));
      }
    }
    setBusy(null);
    setMessages(notes);
  };

  const reorder = async (ids: string[]) => {
    const byId = new Map(photos.map((p) => [p.id, p]));
    const next = ids.map((id, i) => ({ ...byId.get(id)!, sort_order: i }));
    onChange(next);
    const res = await setListingMediaOrderAction({ listing_id: listingId, ids });
    if (res.error) setMessages([t('failed', { name: '' })]);
  };

  const makeCover = async (id: string) => {
    onChange(photos.map((p) => ({ ...p, is_primary: p.id === id })));
    const res = await setListingPrimaryMediaAction({ listing_id: listingId, media_id: id });
    if (res.error) setMessages([t('failed', { name: '' })]);
  };

  const remove = async (id: string) => {
    const res = await deleteListingMediaAction({ listing_id: listingId, media_id: id });
    if (res.error) return setMessages([t('failed', { name: '' })]);
    const rest = photos.filter((p) => p.id !== id);
    onChange(rest.length > 0 && !rest.some((p) => p.is_primary) ? rest.map((p, i) => ({ ...p, is_primary: i === 0 })) : rest);
  };

  const ids = photos.map((p) => p.id);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('formats')}</p>
        <p className="text-sm font-medium tabular-nums">{t('count', { count: photos.length, max: LIMITS.maxPhotos })}</p>
      </div>

      <Input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        multiple
        className="sr-only w-px"
        aria-label={t('add')}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void upload(files);
        }}
      />
      <Button type="button" variant="outline" size="touch" disabled={disabled || busy !== null || photos.length >= LIMITS.maxPhotos} onClick={() => input.current?.click()}>
        <ImagePlus aria-hidden /> {busy ? t('uploading', { name: busy }) : t('drop')}
      </Button>

      {messages.length > 0 && (
        <Alert variant="destructive" role="alert"><AlertDescription>{messages.map((m, i) => <span key={i} className="block">{m}</span>)}</AlertDescription></Alert>
      )}

      {photos.length > 1 && <p className="text-xs text-muted-foreground">{t('dragHint')}</p>}

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((p, i) => {
          const url = resolveMediaUrl(p.storage_url);
          const n = i + 1;
          return (
            <li
              key={p.id}
              draggable={!disabled}
              onDragStart={() => setDragging(p.id)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragging) void reorder(dropBefore(ids, dragging, p.id)); setDragging(null); }}
              className={cn('overflow-hidden rounded-xl border border-border bg-card', dragging === p.id && 'opacity-50')}
            >
              <div className="relative aspect-4/3 bg-muted">
                {url ? <Image src={url} alt={t('photoAlt', { n })} fill sizes="(min-width: 640px) 200px, 45vw" className="object-cover" /> : null}
                {p.is_primary && <span className="absolute start-2 top-2 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">{t('cover')}</span>}
              </div>
              {hints[p.id] && <p className="px-2 pt-2 text-xs text-gold-text">{t(hints[p.id] === 'small' ? 'hintSmall' : 'hintPortrait', { n })}</p>}
              <div className="flex flex-wrap items-center justify-between gap-1 p-1.5">
                <div className="flex">
                  <Button type="button" variant="ghost" size="icon" aria-label={t('earlier', { n })} disabled={disabled || i === 0} onClick={() => void reorder(moveId(ids, p.id, -1))}><ArrowLeft aria-hidden className="rtl:rotate-180" /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={t('later', { n })} disabled={disabled || i === photos.length - 1} onClick={() => void reorder(moveId(ids, p.id, 1))}><ArrowRight aria-hidden className="rtl:rotate-180" /></Button>
                </div>
                <div className="ms-auto flex">
                  {!p.is_primary && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => void makeCover(p.id)}><Star aria-hidden /> {t('makeCover')}</Button>}
                  <Button type="button" variant="ghost" size="icon" aria-label={t('remove', { n })} disabled={disabled} onClick={() => void remove(p.id)}><Trash2 aria-hidden /></Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">{t('videoNote')}</p>
    </div>
  );
}
