import type { Metadata } from 'next';
import { MessageSquare, Tag, Calendar, Bell, Heart, Search, ArrowRight, BadgeCheck, Phone, Mail, ShieldCheck } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { Link } from '@/i18n/navigation';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

export default async function AccountOverviewPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  const { data: profile } = await getTenantProfile();
  const verified = profile?.identity_verification_status === 'verified';

  const cards = [
    { href: '/offers', icon: Tag, title: t('navOffers'), body: t('cardOffersBody') },
    { href: '/appointments', icon: Calendar, title: t('navViewings'), body: t('cardViewingsBody') },
    { href: '/account/requests', icon: MessageSquare, title: t('navRequests'), body: t('cardRequestsBody') },
    { href: '/notifications', icon: Bell, title: t('navNotifications'), body: t('cardNotificationsBody') },
    { href: '/favorites', icon: Heart, title: t('navSavedHomes'), body: t('cardSavedHomesBody') },
    { href: '/saved-searches', icon: Search, title: t('navSavedSearches'), body: t('cardSavedSearchesBody') },
  ];

  return (
    <div>
      <PageHeader
        title={profile?.full_name ? t('welcomeName', { name: profile.full_name }) : t('welcome')}
        description={t('manageSubtitle')}
      />

      {/* Profile summary */}
      <section
        aria-label={t('profileTitle')}
        className="mt-8 flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-2 sm:gap-x-8">
          <div className="flex items-center gap-2.5">
            <dt><Phone className="size-4 text-muted-foreground" aria-label={t('phoneLabel')} /></dt>
            <dd className="font-medium">{profile?.phone_number || '—'}</dd>
          </div>
          <div className="flex min-w-0 items-center gap-2.5">
            <dt><Mail className="size-4 text-muted-foreground" aria-label={t('emailLabel')} /></dt>
            <dd className={cn('truncate', profile?.email ? 'font-medium' : 'text-muted-foreground')}>
              {profile?.email || t('emailNotSet')}
            </dd>
          </div>
        </dl>
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold',
              verified ? 'bg-brand-light text-brand-text' : 'bg-muted text-muted-foreground',
            )}
          >
            {verified ? <BadgeCheck className="size-3.5" aria-hidden /> : <ShieldCheck className="size-3.5" aria-hidden />}
            {verified ? t('identityVerified') : t('identityUnverified')}
          </span>
          <Link href="/account/profile" className="rounded-sm text-sm font-semibold text-brand-text outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            {t('editProfile')}
          </Link>
        </div>
      </section>

      <ul className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <li key={c.href}>
            <Link
              href={c.href}
              className="group flex h-full flex-col rounded-2xl border border-border bg-card p-5 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                <c.icon className="size-5" />
              </span>
              <h2 className="mt-4 flex items-center gap-1.5 font-semibold">
                {c.title}
                <ArrowRight className="size-4 -translate-x-1 text-brand-text opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{c.body}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
