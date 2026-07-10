'use client';

import { X } from 'lucide-react';
import { useRef, useState } from 'react';

import { cn } from '@/lib/utils';

/** Resolve a Supabase Storage object key (or absolute URL) to a display URL. */
export function mediaUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  if (key.startsWith('http')) return key;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return null;
  return `${base}/storage/v1/object/public/media/${key}`;
}

// ── Slot color code (must match the broker mobile app, pr-subcity §3) ─────────
export const SLOT_META: Record<string, { label: string; dot: string; text: string; bg: string }> = {
  available: { label: 'Available', dot: 'bg-emerald-500', text: 'text-emerald-600', bg: 'bg-emerald-500/10' },
  showing_scheduled: { label: 'Showing Scheduled', dot: 'bg-red-500', text: 'text-red-600', bg: 'bg-red-500/10' },
  personal_time: { label: 'Personal Time', dot: 'bg-yellow-500', text: 'text-yellow-600', bg: 'bg-yellow-500/10' },
  company_activity: { label: 'Company Activity', dot: 'bg-blue-500', text: 'text-blue-600', bg: 'bg-blue-500/10' },
  completed: { label: 'Completed', dot: 'bg-neutral-400', text: 'text-muted-foreground', bg: 'bg-muted' },
};

export const OUTCOME_META: Record<string, { label: string; emoji: string }> = {
  interested: { label: 'Interested', emoji: '✅' },
  not_interested: { label: 'Not Interested', emoji: '❌' },
  needs_follow_up: { label: 'Needs Follow-up', emoji: '🔄' },
  owner_cancelled: { label: 'Owner Cancelled', emoji: '🚫' },
  tenant_did_not_attend: { label: 'No Show', emoji: '👻' },
};

/** Inline full-screen image viewer (never opens a new tab — pr-subcity mobile req). */
export function Lightbox({ images, labels }: { images: string[]; labels?: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const urls = images.map(mediaUrl).filter(Boolean) as string[];
  if (urls.length === 0) return <p className="text-sm text-muted-foreground">No documents uploaded.</p>;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {urls.map((u, i) => (
          <button
            key={u}
            type="button"
            onClick={() => setOpen(i)}
            className="relative h-20 w-20 overflow-hidden rounded-lg border border-border"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt={labels?.[i] ?? `Document ${i + 1}`} className="h-full w-full object-cover" />
          </button>
        ))}
      </div>

      {open !== null ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setOpen(null)}
        >
          <button
            type="button"
            aria-label="Close"
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white"
            onClick={() => setOpen(null)}
          >
            <X className="h-6 w-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={urls[open]} alt="Document" className="max-h-full max-w-full rounded-lg object-contain" />
        </div>
      ) : null}
    </>
  );
}

/** OTP-style 6-digit input for the showing code (large tap targets). */
export function OtpInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');
  return (
    <button type="button" className="w-full" onClick={() => ref.current?.focus()}>
      <div className="flex justify-between gap-2">
        {digits.map((d, i) => (
          <div
            key={i}
            className={cn(
              'flex h-14 flex-1 items-center justify-center rounded-lg border-2 text-2xl font-bold',
              i === value.length ? 'border-primary' : 'border-border',
            )}
          >
            {d.trim()}
          </div>
        ))}
      </div>
      <input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        maxLength={6}
        className="absolute h-0 w-0 opacity-0"
        aria-label="Showing code"
      />
    </button>
  );
}

/** Sticky bottom action bar so primary actions are always reachable on mobile. */
export function StickyBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-4 mt-6 border-t border-border bg-background/95 p-4 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex max-w-2xl gap-3">{children}</div>
    </div>
  );
}
