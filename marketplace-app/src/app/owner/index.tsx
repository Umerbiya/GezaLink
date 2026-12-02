import { Redirect } from 'expo-router';

/** `/owner` is now the lister's area (S3.6). Kept so a notification or a link from an installed build still lands somewhere. */
export default function OwnerIndexRedirect() {
  return <Redirect href="/my-listings" />;
}
