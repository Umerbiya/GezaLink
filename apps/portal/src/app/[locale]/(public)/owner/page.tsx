import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BadgeCheck, Home, Smartphone, Plus, ShieldCheck } from 'lucide-react';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { getOwnerListings } from '@Gezalink/api/public/owner-listings';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { ownerAppLink, ownerStatusKey, ownerStatusVariant } from '@/lib/owner-listing-status';

export default async function OwnerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'owner' });
  const { data: profile } = await getTenantProfile();
  if (!profile) redirect(`/${locale}`);

  // Not yet an owner — explain how to become one.
  if (!profile.is_owner) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <Home className="mx-auto size-10 text-primary" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{t('ctaTitle')}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{t('ctaBody')}</p>
        <div className="mt-8 grid gap-4 text-left sm:grid-cols-3">
          {[
            { icon: ShieldCheck, key: 'Verify' },
            { icon: Home, key: 'Add' },
            { icon: BadgeCheck, key: 'Publish' },
          ].map((s) => (
            <div key={s.key} className="rounded-xl border border-border p-4">
              <s.icon className="size-5 text-primary" />
              <p className="mt-2 text-sm font-semibold">{t(`step${s.key}Title`)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t(`step${s.key}Body`)}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 flex items-center justify-center gap-2 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
          <Smartphone className="size-4 shrink-0 text-primary" />
          <p>{t('appNote')}</p>
        </div>
      </div>
    );
  }

  const { data: listings } = await getOwnerListings();
  const items = listings ?? [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{t('myProperties')}</h1>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">
          <Plus className="size-4" /> {t('addInApp')}
        </span>
      </div>
      {/* A deliberate scope (audit A5): the web is a read-only view; the app is where owners act. */}
      <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
        <Smartphone className="mt-0.5 size-4 shrink-0 text-primary" />
        {t('manageInAppNote')}
      </p>

      {items.length === 0 ? (
        <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
          <Home className="size-10 text-muted-foreground" />
          <p className="mt-4 text-lg font-medium">{t('noProperties')}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('noPropertiesBody')}</p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border rounded-xl border border-border">
          {items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{l.title}</p>
                <p className="text-sm text-muted-foreground">{formatEtb(String(l.price), priceUnitForPurpose(l.purpose))}</p>
                {l.status === 'draft' && l.rejection_reason?.trim() && (
                  <p className="mt-1 text-xs text-destructive">{t('changesRequestedNote', { reason: l.rejection_reason })}</p>
                )}
              </div>
              <div className="flex items-center gap-3">
                {l.is_boosted && <Badge className="bg-gold text-white hover:bg-gold">{t('featured')}</Badge>}
                <Badge variant={ownerStatusVariant(l.status, l.rejection_reason)}>
                  {ownerStatusKey(l.status, l.rejection_reason) ? t(ownerStatusKey(l.status, l.rejection_reason)!) : l.status}
                </Badge>
                {l.status === 'active' && (
                  <Link href={`/listings/${l.id}`} className="text-sm font-medium text-primary hover:underline">
                    {t('view')}
                  </Link>
                )}
                {/* Plain anchor: gezalink:// is an external scheme, not a portal route. */}
                <a href={ownerAppLink(l.id)} className="text-sm font-medium text-primary hover:underline">
                  {t('manageInApp')}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
