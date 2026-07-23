'use client';

import { useState } from 'react';
import { MessageCircle, Send, CalendarDays, ShieldCheck, Heart } from 'lucide-react';
import { submitLead } from '@Gezalink/api/public/leads';
import { Button } from '@/components/ui/button';
import { cn, formatETB } from '@/lib/utils';
import { useGatedAction } from '@/hooks/use-gated-action';
import { useFavoritesStore } from '@/stores/favorites';
import { ShareButton } from '@/components/marketplace/share-button';

/**
 * Listing contact surface: a sticky desktop rail card and a fixed mobile bottom
 * bar, sharing one reveal state. Implements the gated flow (§4/flow #3):
 * click → auth modal → `submitLead` → reveal the routed WhatsApp/Telegram links.
 *
 * NOTE (needs backend): the broker's own identity/response-time isn't exposed by
 * the managed marketplace (contact is routed to protect brokers). The trust
 * block therefore represents platform verification, not an individual agent. If
 * an agent mini-profile is wanted, add fields to `getListingDetail`.
 */
export function ListingContact({
  listingId,
  title,
  price,
  purpose,
  showDirectContact,
  whatsappLink,
  telegramLink,
}: {
  listingId: string;
  title: string;
  price: string;
  purpose: string;
  showDirectContact: boolean;
  whatsappLink: string | null;
  telegramLink: string | null;
}) {
  const gated = useGatedAction();
  const [revealed, setRevealed] = useState<{ wa: string; tg: string | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const hydrated = useFavoritesStore((s) => s.hydrated);
  const isFav = useFavoritesStore((s) => s.ids.includes(listingId));
  const toggleFav = useFavoritesStore((s) => s.toggle);
  const saved = hydrated && isFav;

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

  const contactLinks = (
    <div className="space-y-2">
      {wa && (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#25D366] font-medium text-white hover:opacity-90"
        >
          <MessageCircle className="size-4" /> WhatsApp
        </a>
      )}
      {tg && (
        <a
          href={tg}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#229ED9] font-medium text-white hover:opacity-90"
        >
          <Send className="size-4" /> Telegram
        </a>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <div className="hidden rounded-2xl border border-border bg-card p-5 shadow-sm lg:block">
        <div className="flex items-center gap-3 border-b border-border pb-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-light text-brand">
            <ShieldCheck className="size-6" />
          </span>
          <div>
            <p className="text-sm font-semibold">Verified by GezaLink</p>
            <p className="text-xs text-muted-foreground">Karta-checked · contact routed securely</p>
          </div>
        </div>

        <div className="pt-4">
          <p className="text-3xl font-bold tracking-tight">{formatETB(price)}</p>
          <p className="text-sm text-muted-foreground">{purpose === 'sale' ? 'For sale' : 'For rent'}</p>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleFav(listingId)}
            aria-pressed={saved}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <Heart className={cn('size-4', saved && 'fill-[var(--danger)] text-[var(--danger)]')} />
            {saved ? 'Saved' : 'Save'}
          </button>
          <ShareButton title={title} className="flex-1 justify-center" />
        </div>

        <div className="mt-4">
          {unlocked && (wa || tg) ? (
            contactLinks
          ) : (
            <div className="space-y-2">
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
            </div>
          )}
        </div>
      </div>

      {/* Mobile sticky bottom bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold leading-tight">{formatETB(price)}</p>
            <p className="text-xs text-muted-foreground">{purpose === 'sale' ? 'For sale' : 'For rent'}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleFav(listingId)}
              aria-label={saved ? 'Remove from saved' : 'Save home'}
              className="grid size-11 place-items-center rounded-full border border-border text-muted-foreground"
            >
              <Heart className={cn('size-5', saved && 'fill-[var(--danger)] text-[var(--danger)]')} />
            </button>
            {unlocked && wa ? (
              <a
                href={wa}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#25D366] px-5 font-semibold text-white"
              >
                <MessageCircle className="size-4" /> WhatsApp
              </a>
            ) : (
              <Button
                size="lg"
                className="gap-2"
                disabled={submitting}
                onClick={() => reveal('Interested in this property (via web)')}
              >
                <MessageCircle className="size-4" /> {submitting ? '…' : 'Contact'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
