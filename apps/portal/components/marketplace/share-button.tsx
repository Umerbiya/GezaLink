'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Share2, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Share control. Uses the native share sheet where available (mobile), otherwise
 * copies the current URL to the clipboard with inline confirmation.
 */
export function ShareButton({ title, className }: { title: string; className?: string }) {
  const t = useTranslations('common');
  const [copied, setCopied] = useState(false);

  const onShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        /* user dismissed — fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — no-op */
    }
  };

  return (
    <button
      type="button"
      onClick={onShare}
      aria-label={copied ? t('linkCopied') : t('share')}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
        className,
      )}
    >
      {copied ? <Check className="size-4 text-primary" /> : <Share2 className="size-4" />}
      {copied ? t('copied') : t('shareShort')}
    </button>
  );
}
