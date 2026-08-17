'use client';

import dynamic from 'next/dynamic';

const View = dynamic(() => import('@/components/marketplace/location-map-view'), {
  ssr: false,
  loading: () => (
    <div className="grid size-full place-items-center bg-muted text-sm text-muted-foreground">
      Loading map…
    </div>
  ),
});

export function LocationMap({ lat, lng, showMap }: { lat: number; lng: number; showMap?: boolean }) {
  return <View lat={lat} lng={lng} showMap={showMap} />;
}
