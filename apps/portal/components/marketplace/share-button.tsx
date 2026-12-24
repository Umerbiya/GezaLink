'use client';

import { useTranslations } from 'next-intl';

import { Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/**
 * Share control. Uses the native share sheet where available (mobile), otherwise
 * copies the current URL to the clipboard and confirms with a toast.
 * `iconOnly` drops the visible label (the accessible name stays) for tight action clusters.
 */
export function ShareButton({
  title,
  className,
  iconOnly = false,
}: {
  title: string;
  className?: string;
  iconOnly?: boolean;
}) {
  const t = useTranslations('common');

  const onShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    if (navigator.share) {
      try {
        await navigator.share({ title, text: title, url });
        return;
      } catch {
        /* user dismissed — fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('linkCopied'));
    } catch {
      /* clipboard blocked — no-op */
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size={iconOnly ? 'icon-md' : 'md'}
      shape="pill"
      onClick={onShare}
      aria-label={t('share')}
      className={className}
    >
      <Share2 aria-hidden />
      {iconOnly ? null : t('shareShort')}
    </Button>
  );
}
