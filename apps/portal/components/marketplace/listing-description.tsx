'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Property description with a "Show more/less" toggle when the copy is long.
 * Collapsed to ~4 lines via line-clamp; the toggle only appears past a length
 * threshold so short descriptions render fully with no control.
 */
export function ListingDescription({ text }: { text: string }) {
  const t = useTranslations('common');
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 320;

  return (
    <div>
      <p
        className={cn(
          'whitespace-pre-line text-sm leading-relaxed text-muted-foreground',
          isLong && !expanded && 'line-clamp-4',
        )}
      >
        {text}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
        >
          {expanded ? t('showLess') : t('showMore')}
          <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} />
        </button>
      )}
    </div>
  );
}
