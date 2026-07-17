import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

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

// `storage_url` on ListingMedia is a relative Supabase Storage path, not a
// full URL — only `watermarked_url` (once watermarking completes) is
// absolute. Media that hasn't been watermarked yet must be resolved through
// this helper or the <img> src is broken.
export function listingMediaUrl(media: { storage_url: string; watermarked_url: string | null }) {
  return media.watermarked_url || `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${media.storage_url}`;
}

// Compact "days left" label for an expiring listing, e.g. "4d" / "Today" / "Expired".
export function daysUntil(date: Date | string): string {
  const diffMs = new Date(date).getTime() - Date.now();
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (days < 0) return 'Expired';
  if (days === 0) return 'Today';
  return `${days}d`;
}
