import Link from 'next/link';
import { ArrowRight, ShieldCheck, UploadCloud, FileSearch, UserCheck, CheckCircle, TrendingUp } from 'lucide-react';

import {
  getFeaturedListings,
  getLatestListings,
  getSubCityListingCounts,
  getPlatformStats,
  getSystemConfig,
} from '@/src/lib/public-listings';

import { HeroSearchBlock } from '@/src/components/home/hero-search';
import { FeaturedCarousel } from '@/src/components/home/featured-carousel';
import { LatestListingsGrid } from '@/src/components/home/latest-grid';
import { PropertyTypeFilterRow, SubCityGrid } from '@/src/components/home/browse-filters';
import { PlatformStatsStrip } from '@/src/components/home/stats-strip';

// ============================================================================
// ISR — 5-minute revalidation for featured and latest listings
// Supabase RLS on the anon key is the DB backstop ensuring is_public = false
// listings are never surfaced even on stale ISR pages.
// ============================================================================

export const revalidate = 300;

// ============================================================================
// METADATA
// ============================================================================

export const metadata = {
  title: 'KirayLink — Property Marketplace in Addis Ababa',
  description:
    'Discover verified apartments, houses, and commercial spaces for rent and sale across Addis Ababa. Every listing is Karta-checked before going live.',
};

// ============================================================================
// HOW IT WORKS — static server component
// ============================================================================

const BUYER_STEPS = [
  {
    icon: <FileSearch size={20} className="text-indigo-600" />,
    title: 'Browse Verified Listings',
    description: 'Every property on KirayLink has been through document verification (Karta ID) before going live.',
  },
  {
    icon: <ShieldCheck size={20} className="text-indigo-600" />,
    title: 'PII is Masked for Safety',
    description: 'Owner contact details and exact coordinates are protected until you trigger a verified showing request.',
  },
  {
    icon: <UserCheck size={20} className="text-indigo-600" />,
    title: 'Agent-Accompanied Showing',
    description: 'A certified KirayLink agent accompanies every premium showing, eliminating scams and coordinating safe escrow.',
  },
];

const OWNER_STEPS = [
  {
    icon: <UploadCloud size={20} className="text-emerald-600" />,
    title: 'Submit Your Asset',
    description: 'Upload photos, set your price, and submit documents. Our verification team reviews within 24 hours.',
  },
  {
    icon: <CheckCircle size={20} className="text-emerald-600" />,
    title: 'Pass Admin Clearance',
    description: 'Your listing enters the admin clearance queue. Verified assets are promoted to Premium automatically.',
  },
  {
    icon: <TrendingUp size={20} className="text-emerald-600" />,
    title: 'Receive Qualified Leads',
    description: 'All buyer contacts flow through the platform. You never share personal info directly — all leads are pre-screened.',
  },
];

function HowItWorks() {
  return (
    <section className="bg-slate-50 py-20" aria-labelledby="how-it-works-heading">
      <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
        <div className="mb-14 text-center">
          <span className="mb-2 inline-block text-xs font-bold uppercase tracking-widest text-indigo-600">
            Platform Intelligence
          </span>
          <h2 id="how-it-works-heading" className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            How KirayLink Works
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-base text-slate-500">
            Two secure channels — one for buyers, one for owners — both protected by our verification layer.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          {/* Buyers */}
          <div className="rounded-2xl border border-indigo-100 bg-white p-8 shadow-sm">
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600">
                <UserCheck size={22} className="text-white" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-indigo-500">For Buyers &amp; Renters</p>
                <h3 className="text-xl font-bold text-slate-900">Secure Discovery</h3>
              </div>
            </div>
            <ol className="space-y-6">
              {BUYER_STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-4">
                  <div className="flex-shrink-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-indigo-200 bg-indigo-50 text-xs font-extrabold text-indigo-700">
                      {i + 1}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      {step.icon}
                      <p className="font-bold text-slate-900">{step.title}</p>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-500">{step.description}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link href="/listings" id="how-it-works-buyer-cta"
              className="mt-8 flex items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-6 py-3 text-sm font-bold text-indigo-700 transition-colors hover:bg-indigo-100">
              Start Browsing <ArrowRight size={15} />
            </Link>
          </div>

          {/* Owners */}
          <div className="rounded-2xl border border-emerald-100 bg-white p-8 shadow-sm">
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-600">
                <UploadCloud size={22} className="text-white" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-emerald-500">For Owners &amp; Brokers</p>
                <h3 className="text-xl font-bold text-slate-900">List Your Asset</h3>
              </div>
            </div>
            <ol className="space-y-6">
              {OWNER_STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-4">
                  <div className="flex-shrink-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-emerald-200 bg-emerald-50 text-xs font-extrabold text-emerald-700">
                      {i + 1}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      {step.icon}
                      <p className="font-bold text-slate-900">{step.title}</p>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-500">{step.description}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link href="/submit" id="how-it-works-owner-cta"
              className="mt-8 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-emerald-700 active:scale-95">
              List Your Property
            </Link>
            <p className="mt-3 text-center text-xs text-slate-400">Free to list · Verification within 24 hrs · No hidden fees</p>
          </div>
        </div>
      </div>
    </section>
  );
}

// ============================================================================
// SECTION HEADER HELPER
// ============================================================================

function SectionHeader({
  eyebrow,
  title,
  subtitle,
  id,
  viewAllHref,
  viewAllLabel,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  id: string;
  viewAllHref?: string;
  viewAllLabel?: string;
}) {
  return (
    <div className="mb-8 flex items-end justify-between gap-4">
      <div>
        <span className="mb-1 block text-xs font-bold uppercase tracking-widest text-indigo-600">{eyebrow}</span>
        <h2 id={id} className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{title}</h2>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      </div>
      {viewAllHref && (
        <Link
          href={viewAllHref}
          className="flex flex-shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-indigo-300 hover:text-indigo-600"
        >
          {viewAllLabel ?? 'View all'} <ArrowRight size={14} />
        </Link>
      )}
    </div>
  );
}

// ============================================================================
// PAGE — ISR Server Component
// ============================================================================

export default async function HomePage() {
  // Parallel data fetch — all cached independently
  const [featuredListings, latestResult, subCities, stats] = await Promise.all([
    getFeaturedListings(),
    getLatestListings(),
    getSubCityListingCounts(),
    getPlatformStats(),
  ]);

  // Anti-leakage threshold — loaded here, used in Phase 7 lead gate.
  // Only used server-side to compute per-listing boolean flags.
  // NEVER passed to client components.
  await getSystemConfig();

  return (
    <>
      {/* ── HERO ─────────────────────────────────────────────────────────── */}
      <section
        className="relative overflow-hidden bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 px-4 py-28 text-center text-white sm:px-6"
        aria-label="Hero search"
      >
        {/* Ambient glow */}
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <div className="absolute -left-32 top-0 h-[500px] w-[500px] rounded-full bg-indigo-600/10 blur-[120px]" />
          <div className="absolute -right-32 bottom-0 h-[400px] w-[400px] rounded-full bg-emerald-600/8 blur-[100px]" />
          <div className="absolute left-1/2 top-1/2 h-[300px] w-[700px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-900/20 blur-[80px]" />
        </div>

        {/* Grid texture */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.8) 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
          aria-hidden="true"
        />

        <div className="relative mx-auto max-w-screen-xl">
          {/* Trust badge */}
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-semibold text-white/70 backdrop-blur-sm">
            <ShieldCheck size={13} className="text-emerald-400" />
            Ethiopia&apos;s Most Trusted Property Marketplace
          </div>

          {/* H1 */}
          <h1 className="mx-auto max-w-4xl text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl md:text-6xl">
            Find your next home{' '}
            <span className="bg-gradient-to-r from-indigo-400 to-emerald-400 bg-clip-text text-transparent">
              in Addis.
            </span>
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base text-slate-400 sm:text-lg">
            Every listing is Karta-verified before it goes live. Browse apartments, houses, condos, commercial spaces and land across all sub-cities.
          </p>

          {/* Search block */}
          <div className="mt-10">
            <HeroSearchBlock />
          </div>

          {/* CTA below search */}
          <div className="mt-8">
            <Link
              href="/listings"
              id="hero-browse-cta"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-300 transition-colors hover:text-white"
            >
              Browse properties in Addis Ababa <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </section>

      {/* ── STATS STRIP ───────────────────────────────────────────────────── */}
      <PlatformStatsStrip stats={stats} />

      {/* ── FEATURED PROPERTIES ───────────────────────────────────────────── */}
      {featuredListings.length > 0 && (
        <section className="bg-slate-50 py-16" aria-labelledby="featured-listings-heading">
          <div className="mx-auto max-w-screen-xl px-4 sm:px-8">
            <SectionHeader
              eyebrow="Featured"
              id="featured-listings-heading"
              title="Featured Properties"
              subtitle="Boosted listings with priority placement — Karta-verified assets"
              viewAllHref="/listings?boosted=true"
              viewAllLabel="All Featured"
            />
            <FeaturedCarousel listings={featuredListings} viewAllHref="/listings?boosted=true" />
          </div>
        </section>
      )}

      {/* ── BROWSE BY PROPERTY TYPE ───────────────────────────────────────── */}
      <section className="bg-white py-16" aria-labelledby="browse-type-section">
        <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
          <PropertyTypeFilterRow />
        </div>
      </section>

      {/* ── LATEST LISTINGS ───────────────────────────────────────────────── */}
      <section className="bg-slate-50 py-16" aria-labelledby="latest-listings-heading">
        <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
          <SectionHeader
            eyebrow="New on Market"
            id="latest-listings-heading"
            title="Latest Listings"
            subtitle={`${latestResult.total.toLocaleString()} active properties — updated continuously`}
            viewAllHref="/listings"
            viewAllLabel="All Listings"
          />
          <LatestListingsGrid listings={latestResult.items} />

          {/* Load more trigger */}
          {latestResult.nextCursor && (
            <div className="mt-10 flex justify-center">
              <Link
                href={`/listings`}
                id="homepage-load-more"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-8 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:border-indigo-300 hover:text-indigo-600"
              >
                See All {latestResult.total.toLocaleString()} Listings <ArrowRight size={14} />
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* ── BROWSE BY SUB-CITY ────────────────────────────────────────────── */}
      {subCities.some((sc) => sc.listing_count > 0) && (
        <section className="bg-white py-16" aria-labelledby="browse-subcity-section">
          <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
            <SubCityGrid subCities={subCities} />
          </div>
        </section>
      )}

      {/* ── HOW IT WORKS ─────────────────────────────────────────────────── */}
      <HowItWorks />

      {/* ── BOTTOM CTA ───────────────────────────────────────────────────── */}
      <section className="bg-indigo-600 py-16 text-center text-white">
        <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Ready to list your property?
          </h2>
          <p className="mx-auto mt-3 max-w-lg text-base text-indigo-200">
            Join {stats.registered_brokers > 0 ? `${stats.registered_brokers}+` : '500+'} owners who trust KirayLink to connect them with verified, pre-screened buyers.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/submit"
              id="bottom-cta-list"
              className="inline-flex items-center gap-2 rounded-full bg-white px-8 py-3.5 text-sm font-extrabold text-indigo-700 shadow-sm transition-all hover:bg-indigo-50 active:scale-95"
            >
              <UploadCloud size={17} /> List for Free
            </Link>
            <Link
              href="/listings"
              id="bottom-cta-browse"
              className="inline-flex items-center gap-2 rounded-full border border-white/30 px-8 py-3.5 text-sm font-bold text-white transition-all hover:bg-white/10"
            >
              Browse Inventory <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
