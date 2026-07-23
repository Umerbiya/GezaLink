import { MapView } from './map-view';

// The map is fully client-interactive; skip prerender.
export const dynamic = 'force-dynamic';

export default function MapPage() {
  return <MapView />;
}
