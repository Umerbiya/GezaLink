import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTenantShowings } from '@Gezalink/api/public/showings';
import { getContactChannels } from '@Gezalink/api/public/contact-attempt';
import { AppointmentDetailView } from '@/components/marketplace/appointment-detail-view';
import { Link } from '@/i18n/navigation';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Viewing · GezaLink' };

export default async function AppointmentDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;

  // The tenant's showings are few, so one fetch backs both the list and detail
  // (mirrors the mobile appointments provider's shared dataset + getById).
  const [res, channels] = await Promise.all([getTenantShowings(), getContactChannels()]);

  if (res.error === 'UNAUTHENTICATED' || res.error === 'UNAUTHORIZED')
    redirect(`/${locale}?signin=1&redirect=/appointments`);

  const showing = res.data?.find((s) => s.id === id);

  if (!showing) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 px-4 py-20 text-center">
        <p className="text-lg font-semibold">Viewing not found</p>
        <p className="text-sm text-muted-foreground">
          It may have been cancelled or removed.
        </p>
        <Link href="/appointments" className="text-sm font-medium text-primary hover:underline">
          ← My viewings
        </Link>
      </div>
    );
  }

  return <AppointmentDetailView showing={showing} channels={channels} />;
}
