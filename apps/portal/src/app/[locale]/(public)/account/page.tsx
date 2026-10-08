import { MessageSquare, Tag, Calendar, Bell, Heart, Search, ArrowRight, BadgeCheck, Phone, Mail, ShieldCheck } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { Link } from '@/i18n/navigation';

export default async function AccountOverviewPage() {
  const t = await getTranslations('account');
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
      <h1 className="text-2xl font-bold tracking-tight">
        {profile?.full_name ? t('welcomeName', { name: profile.full_name }) : t('welcome')}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('manageSubtitle')}</p>

      {/* Profile summary */}
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border p-5">
        <div className="flex items-center gap-2 text-sm">
          <Phone className="size-4 text-muted-foreground" />
          <span className="font-medium">{profile?.phone_number || '—'}</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Mail className="size-4 text-muted-foreground" />
          <span className={profile?.email ? 'font-medium' : 'text-muted-foreground'}>
            {profile?.email || t('emailNotSet')}
          </span>
        </div>
        <span
          className={
            verified
              ? 'ml-auto inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary'
              : 'ml-auto inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground'
          }
        >
          {verified ? <BadgeCheck className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
          {verified ? t('identityVerified') : t('identityUnverified')}
        </span>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="group rounded-xl border border-border p-5 transition-shadow hover:shadow-md"
          >
            <c.icon className="size-6 text-primary" />
            <h2 className="mt-3 flex items-center gap-1 text-sm font-semibold">
              {c.title}
              <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">{c.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
