import { notFound } from 'next/navigation';

/**
 * Catch-all for URLs under `/{locale}/` that match no route. Calling
 * `notFound()` here renders `(public)/not-found.tsx` inside the marketplace
 * chrome, instead of Next's bare default 404 (which, with the root layout under
 * `[locale]`, has no header, footer, theme or locale). Static siblings such as
 * `admin`, `auth` and `listings` always outrank a catch-all.
 */
export default function UnmatchedRoute() {
  notFound();
}
