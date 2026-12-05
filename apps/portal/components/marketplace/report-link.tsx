'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ReportListingDialog } from '@/components/marketplace/report-listing';

/**
 * A plain, visible "Report this listing" at the end of the page (S6.3). The overflow menu in the header still has it; a person looking
 * for it at the bottom, or on a phone where the menu is easy to miss, finds it here. Same dialog, same server action.
 */
export function ReportLink({ listingId }: { listingId: string }) {
  const t = useTranslations('listingDetail');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-5 text-sm text-muted-foreground">
      <span>{t('reportPrompt')}</span>
      <Button type="button" variant="ghost" size="md" shape="pill" onClick={() => setOpen(true)} className="text-sm">
        <Flag aria-hidden /> {t('reportAction')}
      </Button>
      <ReportListingDialog listingId={listingId} open={open} onOpenChange={setOpen} />
    </div>
  );
}
