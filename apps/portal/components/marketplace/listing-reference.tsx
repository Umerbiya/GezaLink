'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The property reference a customer quotes, with one tap to copy it. */
export function ListingReference({ value, className }: { value: string; className?: string }) {
  const t = useTranslations('listingReference');
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(t('copied'));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the number is selectable */
    }
  };

  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span>{t('label')}:</span>
      <span className="select-all font-mono font-medium tabular-nums text-foreground" data-testid="listing-reference">
        {value}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" onClick={copy} aria-label={t('copy')} title={t('copy')} className="-my-2">
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </span>
  );
}
