'use client';

import dynamic from 'next/dynamic';
import { MapLoading } from '@/components/marketplace/map-loading';

const View = dynamic(() => import('@/components/marketplace/location-map-view'), {
  ssr: false,
  loading: () => <MapLoading />,
});

export function LocationMap({
  lat,
  lng,
  showMap,
  interactive,
}: {
  lat: number;
  lng: number;
  showMap?: boolean;
  interactive?: boolean;
}) {
  return <View lat={lat} lng={lng} showMap={showMap} interactive={interactive} />;
}
