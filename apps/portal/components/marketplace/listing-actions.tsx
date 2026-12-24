'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Flag, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { FavoriteButton } from '@/components/marketplace/favorite-button';
import { ShareButton } from '@/components/marketplace/share-button';
import { ReportListingDialog } from '@/components/marketplace/report-listing';

/**
 * The listing's one action cluster: save, share, and an overflow menu holding the low-emphasis
 * "Report this listing". The contact rail and the mobile bar carry only conversion actions, so
 * these three are not repeated there (audit X-02).
 */
export function ListingActions({ listingId, title, reference }: { listingId: string; title: string; reference: string }) {
  const t = useTranslations('listingDetail');
  const tCommon = useTranslations('common');
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <div className="flex shrink-0 items-center gap-2">
      <FavoriteButton listingId={listingId} size={20} className="bg-background shadow-none ring-border" />
      <ShareButton title={`${title} (${reference})`} iconOnly />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button type="button" variant="outline" size="icon-md" shape="pill" aria-label={t('moreActions')} />}
        >
          <MoreHorizontal aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          <DropdownMenuItem onClick={() => setReportOpen(true)}>
            <Flag aria-hidden /> {tCommon('reportListing')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ReportListingDialog listingId={listingId} open={reportOpen} onOpenChange={setReportOpen} />
    </div>
  );
}
