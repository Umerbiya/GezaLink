import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { resolveListingMediaUrl } from "@Gezalink/api/media-url"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatETB(price: string | number) {
  return new Intl.NumberFormat('en-ET', {
    style: 'currency',
    currency: 'ETB',
    maximumFractionDigits: 0,
  }).format(Number(price));
}

// Resolve a listing media row to a display URL. Accepts bare object keys
// (the post-2026-07-18 canonical format) as well as legacy full URLs, and
// swaps to NEXT_PUBLIC_MEDIA_CDN_BASE when set so a Cloudflare R2 cutover
// is a one-line env change.
export function listingMediaUrl(media: { storage_url: string; watermarked_url: string | null }) {
  return resolveListingMediaUrl(media) ?? '';
}

// Compact "days left" label for an expiring listing, e.g. "4d" / "Today" / "Expired".
export function daysUntil(date: Date | string): string {
  const diffMs = new Date(date).getTime() - Date.now();
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (days < 0) return 'Expired';
  if (days === 0) return 'Today';
  return `${days}d`;
}
