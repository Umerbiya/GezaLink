import { getTranslations } from 'next-intl/server';
import { MapPin } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import type { AgencyCard as AgencyCardData } from '@Gezalink/api/public/lister-profile';
import { Link } from '@/i18n/navigation';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';

/**
 * One agency in the directory (S6.3): logo or initial, name (the link to its page), area, badges and how many listings are live.
 * Badges are what the database derived (D17); the card shows the three trust badges and the status ones, like the agency's own page.
 */
export async function AgencyCard({ agency }: { agency: AgencyCardData }) {
  const t = await getTranslations('listerPage');
  const logo = resolveMediaUrl(agency.logo_key);
  const place = [agency.sub_city_name, agency.city_name].filter(Boolean).join(', ');
  const initial = Array.from(agency.business_name.trim())[0]?.toUpperCase() ?? '?';

  return (
    <article className="group relative flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-md has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background">
      <div className="flex items-start gap-3">
        <Avatar className="size-14 shrink-0 rounded-xl after:rounded-xl" aria-hidden>
          {logo ? <AvatarImage src={logo} alt="" className="rounded-xl object-contain" /> : null}
          <AvatarFallback className="rounded-xl bg-brand-light text-xl font-semibold text-brand-text">{initial}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold leading-snug">
            {/* The whole card is the target: the link's own box is stretched over it. */}
            <Link href={`/agencies/${agency.slug}`} className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-2xl">
              {agency.business_name}
            </Link>
          </h2>
          {place ? (
            <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{place}</span>
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
        <TrustBadges badges={agency.trust_badges} />
        <StatusBadges badges={agency.status_badges} memberSince={agency.member_since} />
      </div>
      <p className="mt-auto pt-1 text-sm font-medium text-foreground">{t('listingsCount', { count: agency.listing_count })}</p>
    </article>
  );
}
