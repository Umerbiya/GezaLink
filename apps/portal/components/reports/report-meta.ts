/** Formatting shared by the workflow reports. Pure. */

export const fmtMinutes = (m: number | null): string =>
  m === null ? '—' : m >= 1440 ? `${Math.round((m / 1440) * 10) / 10}d` : m >= 60 ? `${Math.round((m / 60) * 10) / 10}h` : `${m}m`;

/** `0.4286` → `42.9%`. */
export const fmtPct = (r: number): string => `${Math.round(r * 1000) / 10}%`;

export const humanize = (s: string): string => s.replace(/_/g, ' ');

/** Tone for a funnel step's conversion, as the old funnel coloured it. */
export function conversionTone(pct: number): string {
  return pct >= 50 ? 'text-emerald-500' : pct >= 20 ? 'text-amber-500' : 'text-red-400';
}
