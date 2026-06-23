'use client';

import dynamic from 'next/dynamic';

// Dynamically loaded with ssr:false so Leaflet never runs on the server
const ListingMapInner = dynamic(() => import('./listing-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-slate-100 text-sm text-slate-500 rounded-xl">
      Loading map…
    </div>
  ),
});

interface Props {
  lat: number;
  lng: number;
  title: string;
}

export function ListingMapWrapper({ lat, lng, title }: Props) {
  return <ListingMapInner lat={lat} lng={lng} title={title} />;
}
