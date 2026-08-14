import { ErrorView } from '@/components/errors/error-view';

/** Rendered by Expo Router for any URL/deep link that doesn't match a route. */
export default function NotFoundScreen() {
  return <ErrorView kind="not-found" variant="full" />;
}
