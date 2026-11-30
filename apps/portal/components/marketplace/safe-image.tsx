'use client';

import { useState } from 'react';
import Image, { type ImageProps } from 'next/image';
import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * `next/image` that shows a muted placeholder when the file fails to load (a deleted or
 * mistyped key) instead of an empty grey box. Fill-mode only: it sizes itself to its parent.
 * The failure is remembered per `src`, so a new image in the same slot gets another try.
 */
export function SafeImage({
  fallbackClassName,
  ...props
}: Omit<ImageProps, 'fill'> & { fallbackClassName?: string }) {
  const [failedSrc, setFailedSrc] = useState<unknown>(null);
  if (!props.src || failedSrc === props.src) {
    return (
      <div className={cn('absolute inset-0 grid place-items-center bg-muted text-muted-foreground/70', fallbackClassName)}>
        <ImageOff className="size-8" aria-hidden />
      </div>
    );
  }
  // `alt` is a required prop of ImageProps; the lint rule cannot see it through the spread.
  // eslint-disable-next-line jsx-a11y/alt-text
  return <Image {...props} fill onError={() => setFailedSrc(props.src)} />;
}
