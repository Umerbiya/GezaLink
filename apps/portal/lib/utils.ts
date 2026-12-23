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

// Public-marketplace price formatters (mobile parity — amount first, "ETB"
// trails, "/ month" for rentals). Prefer these over `formatETB` on the
// tenant-facing `(public)/*` surfaces. `formatEtb` is no-float; `formatEtbCompact`
// abbreviates for cards/pins. See `@Gezalink/core-sdk/format/price`.
export { formatEtb, formatEtbCompact, priceUnitForPurpose } from '@Gezalink/core-sdk'
export type { PriceUnit } from '@Gezalink/core-sdk'

// Resolve a listing media row to a display URL. Accepts bare object keys
// (the post-2026-07-18 canonical format) as well as legacy full URLs, and
// swaps to NEXT_PUBLIC_MEDIA_CDN_BASE when set so a Cloudflare R2 cutover
// is a one-line env change.
export function listingMediaUrl(media: { storage_url: string; watermarked_url: string | null }) {
  return resolveListingMediaUrl(media) ?? '';
}

// Floor level for display: negatives are basements, 0 is ground.
// e.g. -2 → "B2", -1 → "B1", 0 → "G", 3 → "3". (mobile `lib/format.ts:62-66`)
export function formatFloor(level: number): string {
  if (level < 0) return `B${Math.abs(level)}`;
  if (level === 0) return 'G';
  return String(level);
}

// Short calendar date, e.g. "Sep 1, 2026". Accepts an ISO YYYY-MM-DD string, or a full timestamp, shown as its day in Addis Ababa.
export function formatShortDate(iso: string): string {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(dayOnly ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(dayOnly ? {} : { timeZone: 'Africa/Addis_Ababa' }) });
}

// Long viewing date from a full ISO timestamp, e.g. "Mon, Sep 1, 2026".
export function formatViewingDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

// Clock time from a full ISO timestamp, e.g. "2:30 PM".
export function formatViewingTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// Short "time ago" label, e.g. "just now" / "5m ago" / "3h ago" / "2d ago".
export function timeAgo(date: Date | string): string {
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

// Compact "days left" label for an expiring listing, e.g. "4d" / "Today" / "Expired".
export function daysUntil(date: Date | string): string {
  const diffMs = new Date(date).getTime() - Date.now();
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (days < 0) return 'Expired';
  if (days === 0) return 'Today';
  return `${days}d`;
}
