import { Redirect, useLocalSearchParams } from 'expo-router';

/** `/owner/<id>` is a listing's own screen under My listings (S3.6); the server still writes this spelling in its notifications. */
export default function OwnerListingRedirect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={{ pathname: '/my-listings/[id]', params: { id } }} />;
}
