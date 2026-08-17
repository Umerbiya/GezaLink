'use client';

import { useState } from 'react';
import { MessageCircle, Send, CalendarDays } from 'lucide-react';
import { submitLead } from '@Gezalink/api/public/leads';
import { Button } from '@/components/ui/button';
import { formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { useGatedAction } from '@/hooks/use-gated-action';

/**
 * Listing contact panel implementing the gated conversion flow (§4 / flow #3):
 * a guest's "Contact agent" click is intercepted by the auth modal; on success
 * the captured action replays — logging the lead via `submitLead` and revealing
 * the routed WhatsApp/Telegram links it returns. Returning users whom the server
 * already unlocked (`showDirectContact`) see the links immediately.
 */
export function ContactCard({
  listingId,
  price,
  purpose,
  showDirectContact,
  whatsappLink,
  telegramLink,
}: {
  listingId: string;
  price: string;
  purpose: string;
  showDirectContact: boolean;
  whatsappLink: string | null;
  telegramLink: string | null;
}) {
  const gated = useGatedAction();
  const [revealed, setRevealed] = useState<{ wa: string; tg: string | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const wa = revealed?.wa ?? (showDirectContact ? whatsappLink : null);
  const tg = revealed?.tg ?? (showDirectContact ? telegramLink : null);
  const unlocked = Boolean(revealed) || showDirectContact;

  const reveal = (message: string) =>
    gated(
      async () => {
        setSubmitting(true);
        try {
          const res = await submitLead({ listingId, message, tcAccepted: true });
          if (res.data) setRevealed({ wa: res.data.subcity_whatsapp, tg: res.data.subcity_telegram });
        } finally {
          setSubmitting(false);
        }
      },
      { reason: 'Sign in to contact the agent' },
    );

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <p className="text-2xl font-bold tracking-tight">{formatEtb(price, priceUnitForPurpose(purpose))}</p>
      <p className="text-sm text-muted-foreground">{purpose === 'sale' ? 'For sale' : 'For rent'}</p>

      <div className="mt-4 space-y-2">
        {unlocked && (wa || tg) ? (
          <>
            {wa && (
              <a
                href={wa}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#25D366] font-medium text-white hover:opacity-90"
              >
                <MessageCircle className="size-4" /> WhatsApp
              </a>
            )}
            {tg && (
              <a
                href={tg}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#0088CC] font-medium text-white hover:opacity-90"
              >
                <Send className="size-4" /> Telegram
              </a>
            )}
          </>
        ) : (
          <>
            <Button
              className="w-full gap-2"
              size="lg"
              disabled={submitting}
              onClick={() => reveal('Interested in this property (via web)')}
            >
              <MessageCircle className="size-4" /> {submitting ? 'Connecting…' : 'Contact agent'}
            </Button>
            <Button
              variant="outline"
              className="w-full gap-2"
              size="lg"
              disabled={submitting}
              onClick={() => reveal('Requesting a showing (via web)')}
            >
              <CalendarDays className="size-4" /> Request a showing
            </Button>
            <p className="pt-1 text-center text-xs text-muted-foreground">
              We’ll connect you through GezaLink’s verified channel.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
