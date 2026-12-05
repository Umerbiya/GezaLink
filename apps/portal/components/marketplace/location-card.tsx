'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, Maximize2, MapPin } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LocationMap } from '@/components/marketplace/location-map';
import { cn } from '@/lib/utils';

/**
 * Map card for the listing's Location section: a static preview with a "View larger map" button
 * (an interactive map in a dialog), and an "Open in Maps" link.
 *
 * The link is offered only when `showMap` is true, i.e. the API returned the exact pin. Otherwise
 * the coordinates are a jittered stand-in and the map draws a generalized-area circle: a link
 * carrying those coordinates would send people to a point that is not the property.
 */
export function LocationCard({
  lat,
  lng,
  showMap,
  areaLabel,
}: {
  lat: number;
  lng: number;
  showMap: boolean;
  areaLabel: string;
}) {
  const t = useTranslations('listingDetail');
  const tCommon = useTranslations('common');
  const [open, setOpen] = useState(false);
  const mapsHref = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

  return (
    <>
      <div className="relative h-64 w-full overflow-hidden rounded-2xl border border-border">
        {/* The preview is a picture: its zoom buttons and marker would be interactive controls nested in `role="img"` (axe:
            nested-interactive), so it is `inert`. The area is said in words under the map, and "Open map" is the interactive view. The
            buttons below are siblings of the preview for the same reason. */}
        <div role="img" aria-label={t('mapPreviewAria')} inert className="size-full">
          <LocationMap lat={lat} lng={lng} showMap={showMap} />
        </div>
        <div className="absolute bottom-3 left-3 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="md"
            shape="pill"
            onClick={() => setOpen(true)}
            className="bg-background/95 shadow-md backdrop-blur hover:bg-background"
          >
            <Maximize2 aria-hidden /> {t('viewLargerMap')}
          </Button>
          {showMap && (
            <a
              href={mapsHref}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' }),
                'bg-background/95 shadow-md backdrop-blur hover:bg-background',
              )}
            >
              <ExternalLink aria-hidden /> {t('openInMaps')}
            </a>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={tCommon('close')} className="h-[80dvh] grid-rows-[auto_minmax(0,1fr)] gap-3 sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5 text-base font-semibold">
              <MapPin className="size-4 text-brand-text" aria-hidden /> {areaLabel}
            </DialogTitle>
          </DialogHeader>
          <div className="overflow-hidden rounded-xl border border-border">
            <LocationMap lat={lat} lng={lng} showMap={showMap} interactive />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
