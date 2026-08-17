import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck, ArrowRight, Search, KeyRound, Quote, Star } from 'lucide-react';
import { searchListings } from '@Gezalink/api/public/search';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { SearchBar } from '@/components/marketplace/search-bar';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { PropertyGridSkeleton } from '@/components/marketplace/skeletons';
import { RecentlyViewedRail } from '@/components/marketplace/recently-viewed-rail';
import { HeroCityscape } from '@/components/marketplace/hero-cityscape';
import { NewsletterSignup } from '@/components/marketplace/newsletter-signup';
import { Reveal } from '@/components/marketplace/reveal';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    alternates: {
      canonical: `/${locale}`,
      languages: Object.fromEntries(routing.locales.map((l) => [l, `/${l}`])),
    },
  };
}

// NOTE (needs backend): these social-proof figures are placeholders. Wire to
// aggregate queries (verified-listing count, distinct sub-cities, etc.). Values
// stay numeric; labels come from the i18n catalog (see STATS/STEPS mapping below).
const STAT_VALUES = ['12,000+', '11', '40,000+', '< 2 hrs'] as const;
const STAT_LABEL_KEYS = ['statsVerifiedListings', 'statsSubcities', 'statsHomeSeekers', 'statsResponse'] as const;

const STEP_ICONS = [Search, ShieldCheck, KeyRound] as const;
const STEP_KEYS = [
  { title: 'stepSearchTitle', body: 'stepSearchBody' },
  { title: 'stepVerifyTitle', body: 'stepVerifyBody' },
  { title: 'stepMoveTitle', body: 'stepMoveBody' },
] as const;

// NOTE (sample copy): replace with real, consented testimonials before launch.
const TESTIMONIALS = [
  { quote: 'No fake listings, no runaround. The photos matched the flat exactly, and the agent was already vetted.', name: 'Marta A.', role: 'Rented in Bole' },
  { quote: 'The Karta check gave me the confidence to buy remotely. Everything was documented and above board.', name: 'Dawit K.', role: 'Bought in Yeka' },
  { quote: 'Listed three properties and had serious, pre-screened enquiries within days. Worth it.', name: 'Sara T.', role: 'Property owner' },
];

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('home');

  const { items } = await searchListings({ tier: 'premium' }, undefined);
  const featured = items.slice(0, 8);

  return (
    <>
      {/* ── Hero: animated 3D emerald cityscape ──────────────────────────── */}
      <section className="relative flex min-h-[86vh] items-center overflow-hidden">
        <HeroCityscape />
        {/* Left scrim so the headline stays legible over the moving scene */}
        <div className="absolute inset-0 z-[1] bg-gradient-to-r from-[#04120e]/85 via-[#04120e]/45 to-transparent" />
        <div className="relative z-10 mx-auto w-full max-w-7xl px-4 py-24 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white backdrop-blur">
              <ShieldCheck className="size-3.5 text-[#7ee0b8]" />
              {t('trustedBadge')}
            </span>
            <h1 className="mt-5 text-4xl font-bold leading-[1.05] tracking-[-0.02em] text-white sm:text-5xl lg:text-6xl">
              {t('heroTitle')}
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/75">{t('heroSubtitle')}</p>
            <div className="mt-8 max-w-xl">
              <SearchBar placeholder={t('searchPlaceholder')} />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-white/80">
              <Link href="/listings" className="font-semibold text-white hover:underline">
                {t('browseInventory')}
              </Link>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="size-4 text-[#7ee0b8]" /> {t('everyListingVerified')}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Trust strip ──────────────────────────────────────────────────── */}
      <section className="border-y border-border bg-muted/40">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 px-4 py-10 sm:px-6 lg:grid-cols-4 lg:px-8">
          {STAT_VALUES.map((value, i) => (
            <div key={STAT_LABEL_KEYS[i]} className="text-center lg:text-left">
              <p className="text-3xl font-bold tracking-tight text-brand">{value}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t(STAT_LABEL_KEYS[i])}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Featured ─────────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28 lg:px-8">
        <Reveal>
          <div className="mb-8 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-3xl font-bold tracking-[-0.02em]">{t('featuredPremiumHomes')}</h2>
              <p className="mt-2 max-w-lg text-muted-foreground">{t('featuredSubtitle')}</p>
            </div>
            <Link
              href="/listings?tier=premium"
              className="hidden shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline sm:flex"
            >
              {t('viewAll')} <ArrowRight className="size-4" />
            </Link>
          </div>
          {featured.length > 0 ? (
            <PropertyGrid items={featured} />
          ) : (
            <PropertyGridSkeleton count={4} />
          )}
        </Reveal>
      </section>

      {/* ── How it works ─────────────────────────────────────────────────── */}
      <section className="border-y border-border bg-muted/30">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28 lg:px-8">
          <Reveal>
            <div className="max-w-2xl">
              <h2 className="text-3xl font-bold tracking-[-0.02em]">{t('howItWorks')}</h2>
              <p className="mt-2 text-muted-foreground">{t('howItWorksSubtitle')}</p>
            </div>
            <ol className="mt-12 grid gap-8 sm:grid-cols-3">
              {STEP_KEYS.map((step, i) => {
                const Icon = STEP_ICONS[i];
                return (
                  <li key={step.title} className="relative">
                    <span className="text-sm font-semibold tabular-nums text-gold">0{i + 1}</span>
                    <span className="mt-4 grid size-12 place-items-center rounded-2xl bg-brand-light text-brand">
                      <Icon className="size-6" />
                    </span>
                    <h3 className="mt-4 text-lg font-semibold">{t(step.title)}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(step.body)}</p>
                  </li>
                );
              })}
            </ol>
          </Reveal>
        </div>
      </section>

      {/* ── Testimonials ─────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28 lg:px-8">
        <Reveal>
          <h2 className="text-3xl font-bold tracking-[-0.02em]">{t('testimonialsTitle')}</h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {TESTIMONIALS.map((tst) => (
              <figure key={tst.name} className="flex flex-col rounded-2xl border border-border bg-card p-6">
                <Quote className="size-6 text-gold" />
                <blockquote className="mt-3 flex-1 text-sm leading-relaxed text-foreground/90">
                  “{tst.quote}”
                </blockquote>
                <div className="mt-5 flex items-center gap-1 text-gold" aria-label="5 out of 5 stars">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className="size-3.5 fill-current" />
                  ))}
                </div>
                <figcaption className="mt-3 flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-brand-light text-sm font-semibold text-brand">
                    {tst.name.charAt(0)}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{tst.name}</span>
                    <span className="block text-xs text-muted-foreground">{tst.role}</span>
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </Reveal>
      </section>

      <RecentlyViewedRail />

      {/* ── Newsletter ───────────────────────────────────────────────────── */}
      <section className="bg-brand">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20 lg:px-8">
          <NewsletterSignup />
        </div>
      </section>
    </>
  );
}
