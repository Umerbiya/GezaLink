import { createNavigation } from 'next-intl/navigation';
import { routing } from './routing';

/**
 * Locale-aware navigation primitives. Import `Link`, `redirect`, `useRouter`,
 * `usePathname`, `getPathname` from here instead of `next/link` / `next/navigation`
 * so the active locale prefix is applied automatically. The admin codemod (P0-B)
 * swaps the raw Next imports for these.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
