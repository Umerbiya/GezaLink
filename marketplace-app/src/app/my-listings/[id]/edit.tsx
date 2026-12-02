import { useLocalSearchParams } from 'expo-router';

import { ListingWizard } from '@/components/lister/listing-wizard';

export default function EditListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ListingWizard listingId={id} />;
}
