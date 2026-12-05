import { getTranslations } from 'next-intl/server';
import { ArrowRight } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import type { ListingLister } from '@Gezalink/api/public/lister-profile';
import { Link } from '@/i18n/navigation';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';
import { cn } from '@/lib/utils';

/**
 * "Who is behind this listing" (S6.3, spec `roles-and-permissions.md` §5): the lister's name, what kind of lister they are, their trust
 * badges (all three, the phone one included: the profile shows it, a card does not, D17) and their status badges, which carry
 * "Responds quickly" and the member year. The badges are what the database derived; nothing here decides one. No phone number and no
 * email: reaching the lister is the contact card's job. The name links to the lister's page, where their other listings are.
 */
export async function ListerCard({ lister, className }: { lister: ListingLister; className?: string }) {
  const t = await getTranslations('listerPage');
  const image = resolveMediaUrl(lister.image_key);
  const href = lister.agency_slug ? `/agencies/${lister.agency_slug}` : `/users/${lister.profile_id}`;
  const initial = Array.from(lister.name.trim())[0]?.toUpperCase() ?? '?';

  return (
    <section aria-labelledby="lister-card-title" className={cn('rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5', className)}>
      <h2 id="lister-card-title" className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {t('listedBy')}
      </h2>
      <div className="mt-3 flex items-start gap-3">
        <Avatar className="size-12 shrink-0" aria-hidden>
          {image ? <AvatarImage src={image} alt="" /> : null}
          <AvatarFallback className="bg-brand-light text-lg font-semibold text-brand-text">{initial}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="break-words font-semibold leading-snug text-foreground">{lister.name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {lister.kind === 'agency' ? t('agencyEyebrow') : t('individualEyebrow')}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 empty:hidden">
        <TrustBadges badges={lister.trust_badges} />
        <StatusBadges badges={lister.status_badges} memberSince={lister.member_since} />
      </div>
      <Link
        href={href}
        className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-sm text-sm font-semibold text-brand-text outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {t('viewListerListings', { count: lister.listing_count })}
        <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
      </Link>
    </section>
  );
}
