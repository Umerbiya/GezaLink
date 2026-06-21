'use client';

import { useState, useTransition } from 'react';
import { Phone, Loader2, Eye } from 'lucide-react';
import { logDirectContactEngagement } from '@/src/app/[locale]/listings/actions';

interface RevealContactProps {
  listingId: string;
  phoneNumber: string;
}

export function RevealContact({ listingId, phoneNumber }: RevealContactProps) {
  const [isRevealed, setIsRevealed] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Mask: show prefix + placeholder dots
  const prefix = phoneNumber.substring(0, 4);
  const maskedStr = `${prefix} ••• •••`;

  const handleReveal = () => {
    if (isRevealed) return;

    startTransition(async () => {
      await logDirectContactEngagement(listingId);
      setIsRevealed(true);
    });
  };

  if (isRevealed) {
    return (
      <a
        href={`tel:${phoneNumber}`}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-700"
      >
        <Phone size={16} />
        {phoneNumber}
      </a>
    );
  }

  return (
    <button
      type="button"
      id={`reveal-contact-${listingId}`}
      onClick={handleReveal}
      disabled={isPending}
      className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-900 px-4 py-3.5 text-center text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-70"
    >
      {isPending ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        <Eye size={16} />
      )}
      {isPending ? 'Unlocking…' : `Reveal Number: ${maskedStr}`}
    </button>
  );
}
