import { getTranslations } from 'next-intl/server';
import { Badge } from '@/components/ui/badge';
import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';
import { cn } from '@/lib/utils';

const TRUST = ['verified_owner', 'verified_agency', 'phone_verified'] as const;
const STATUS = ['pro_member', 'agency_member', 'responds_quickly', 'member_since'] as const;
const LISTING = [
  { key: 'premium', variant: 'muted' },
  { key: 'featured', variant: 'warning' },
  { key: 'price_reduced', variant: 'warning' },
  { key: 'under_offer', variant: 'muted' },
] as const;

/**
 * "What the badges mean" (S6.3, decision D17): the three families, each with the badge as it appears and one sentence on who gave it.
 * The rule that matters is said first: only a document a moderator approved earns a "verified" mark, and a plan or a boost never does.
 * The badges are drawn by the same components as on a card and a profile (`TrustBadges`, `StatusBadges`), so this page cannot drift
 * from them, and the wording is the `badges.*` catalog (en and am). The home page shows it under its own heading level; `/help/badges`
 * is the page for it.
 */
export async function BadgesExplainer({ headingLevel = 'h3', className }: { headingLevel?: 'h2' | 'h3'; className?: string }) {
  const t = await getTranslations('badges');
  const tCard = await getTranslations('card');
  const Heading = headingLevel;
  const year = new Date().getFullYear();

  const family = 'rounded-2xl border border-border bg-card p-5 shadow-sm';
  const row = 'flex flex-col gap-1.5 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0';

  return (
    <div className={cn('grid gap-5 lg:grid-cols-3', className)}>
      <section aria-labelledby="badges-trust" className={family}>
        <Heading id="badges-trust" className="text-lg font-semibold">{t('explain.trustTitle')}</Heading>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t('explain.trustBody')}</p>
        <ul className="mt-4">
          {TRUST.map((b) => (
            <li key={b} className={row}>
              <span className="flex"><TrustBadges badges={[b]} /></span>
              <span className="text-sm text-muted-foreground">{t(`explain.${b}`)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="badges-status" className={family}>
        <Heading id="badges-status" className="text-lg font-semibold">{t('explain.statusTitle')}</Heading>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t('explain.statusBody')}</p>
        <ul className="mt-4">
          {STATUS.map((b) => (
            <li key={b} className={row}>
              <span className="flex"><StatusBadges badges={[b]} memberSince={year} /></span>
              <span className="text-sm text-muted-foreground">{t(`explain.${b}`)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="badges-listing" className={family}>
        <Heading id="badges-listing" className="text-lg font-semibold">{t('explain.listingTitle')}</Heading>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t('explain.listingBody')}</p>
        <ul className="mt-4">
          {LISTING.map(({ key, variant }) => (
            <li key={key} className={row}>
              <span className="flex"><Badge variant={variant} size="lg">{tCard(key === 'price_reduced' ? 'priceReduced' : key === 'under_offer' ? 'underOffer' : key)}</Badge></span>
              <span className="text-sm text-muted-foreground">{t(`explain.${key}`)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
