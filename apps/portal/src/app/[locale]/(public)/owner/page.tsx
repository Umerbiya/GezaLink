import { redirect } from 'next/navigation';
import { BadgeCheck, Home, Smartphone, Plus, ShieldCheck } from 'lucide-react';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { getOwnerListings } from '@Gezalink/api/public/owner-listings';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { formatEtb, priceUnitForPurpose } from '@/lib/utils';

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  pending_review: 'In review',
  active: 'Live',
  rejected: 'Rejected',
  expired: 'Expired',
  closed: 'Closed',
};

function statusVariant(status: string): 'default' | 'secondary' | 'outline' | 'destructive' {
  if (status === 'active') return 'default';
  if (status === 'rejected' || status === 'expired' || status === 'closed') return 'destructive';
  if (status === 'pending_review') return 'secondary';
  return 'outline';
}

export default async function OwnerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { data: profile } = await getTenantProfile();
  if (!profile) redirect(`/${locale}`);

  // Not yet an owner — explain how to become one.
  if (!profile.is_owner) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <Home className="mx-auto size-10 text-primary" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">List your property on GezaLink</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Reach verified, pre-screened renters and buyers. To start listing, verify your identity — this
          keeps the marketplace trustworthy for everyone.
        </p>
        <div className="mt-8 grid gap-4 text-left sm:grid-cols-3">
          {[
            { icon: ShieldCheck, t: 'Verify identity', d: 'One-time ID check to unlock listing.' },
            { icon: Home, t: 'Add your property', d: 'Photos, price and details.' },
            { icon: BadgeCheck, t: 'We verify & publish', d: 'Karta-checked, then live.' },
          ].map((s) => (
            <div key={s.t} className="rounded-xl border border-border p-4">
              <s.icon className="size-5 text-primary" />
              <p className="mt-2 text-sm font-semibold">{s.t}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{s.d}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 flex items-center justify-center gap-2 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
          <Smartphone className="size-4 shrink-0 text-primary" />
          <p>Get started in the GezaLink app — identity verification and photo upload are built in.</p>
        </div>
      </div>
    );
  }

  const { data: listings } = await getOwnerListings();
  const items = listings ?? [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">My properties</h1>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">
          <Plus className="size-4" /> Add a property in the GezaLink app
        </span>
      </div>

      {items.length === 0 ? (
        <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
          <Home className="size-10 text-muted-foreground" />
          <p className="mt-4 text-lg font-medium">No properties yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Add your first property from the GezaLink app to see it here.
          </p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border rounded-xl border border-border">
          {items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{l.title}</p>
                <p className="text-sm text-muted-foreground">{formatEtb(String(l.price), priceUnitForPurpose(l.purpose))}</p>
              </div>
              <div className="flex items-center gap-3">
                {l.is_boosted && <Badge className="bg-gold text-white hover:bg-gold">Featured</Badge>}
                <Badge variant={statusVariant(l.status)}>{STATUS_LABEL[l.status] ?? l.status}</Badge>
                {l.status === 'active' && (
                  <Link href={`/listings/${l.id}`} className="text-sm font-medium text-primary hover:underline">
                    View
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
