import { redirect } from 'next/navigation';
import { getMyProfile, listReservationConflicts } from '@Gezalink/api';
import { ReservationConflictsPanel } from '@/components/reservations/ReservationConflictsPanel';

export const metadata = { title: 'Reservation Conflicts | Gezalink Portal' };

export default async function ReservationConflictsPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) redirect('/admin');

  const { data: conflicts, error } = await listReservationConflicts();
  if (error || !conflicts) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load reservation conflicts: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <ReservationConflictsPanel conflicts={conflicts} />
    </div>
  );
}
