import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTenantShowings } from '@Gezalink/api/public/showings';
import { AppointmentsList } from '@/components/marketplace/appointments-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'My viewings · GezaLink' };

export default async function AppointmentsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const res = await getTenantShowings();

  // Middleware already blocks anonymous access; this guards the edge case where the
  // session lapsed (or a non-tenant hit the page) between the cookie check and here.
  if (res.error === 'UNAUTHENTICATED' || res.error === 'UNAUTHORIZED')
    redirect(`/${locale}?signin=1&redirect=/appointments`);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight">My viewings</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Track your property viewings, cancel, or reschedule through the call center.
      </p>

      <AppointmentsList initialItems={res.data ?? []} initialError={!!res.error} />
    </div>
  );
}
