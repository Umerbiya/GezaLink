'use client';

import { MessageCircle, MessageSquare } from 'lucide-react';
import { SlideUpBar } from './motion-wrappers';

interface MobileStickyCTAProps {
  price: string;
  pricePeriod: string;
  showDirectContact: boolean;
  whatsappLink?: string | null;
  disabled?: boolean;
}

export function MobileStickyCTA({
  price, pricePeriod, showDirectContact, whatsappLink, disabled,
}: MobileStickyCTAProps) {
  return (
    <SlideUpBar className="fixed inset-x-0 bottom-0 z-50 flex h-16 items-center gap-3 border-t border-slate-200 bg-white px-4 pb-safe md:hidden">
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-extrabold tracking-tight text-slate-900">{price}</p>
        <p className="text-[11px] font-medium text-slate-500">{pricePeriod}</p>
      </div>

      {disabled ? (
        <button
          disabled
          className="flex h-11 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-slate-200 px-5 text-sm font-bold text-slate-400"
        >
          Unavailable
        </button>
      ) : showDirectContact && whatsappLink ? (
        <a
          href={whatsappLink}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-green-600 px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-green-700"
        >
          <MessageCircle size={16} /> WhatsApp
        </a>
      ) : (
        <button
          type="button"
          onClick={() => document.getElementById('contact-agent-btn')?.click()}
          className="flex h-11 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-indigo-700"
        >
          <MessageSquare size={16} /> Contact Agent
        </button>
      )}
    </SlideUpBar>
  );
}
