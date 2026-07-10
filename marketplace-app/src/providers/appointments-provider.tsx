import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';

import { useAuth } from '@/providers/auth-provider';
import { fetchServerApplications } from '@/services/supabase/applications-repo';
import type { Appointment, AppointmentStatus } from '@/types/appointment';

interface AppointmentsContextValue {
  appointments: Appointment[];
  hydrated: boolean;
  /** Returns appointments filtered by status. */
  getByStatus: (status: AppointmentStatus) => Appointment[];
  /** Returns the soonest upcoming appointment (for the Explore banner). */
  nextAppointment: Appointment | null;
}

const AppointmentsContext = createContext<AppointmentsContextValue | null>(null);

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=70';

function mapShowingStatusToAppointment(status: string): AppointmentStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'bypassed':
      return 'cancelled';
    default:
      return 'upcoming';
  }
}

/**
 * Reactive store of the tenant's appointments. Backed by the server showing_requests
 * via the `get_my_applications` RPC. Only showings that have a scheduled date are
 * surfaced as appointments.
 */
export function AppointmentsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!user) {
        if (active) {
          setAppointments([]);
          setHydrated(true);
        }
        return;
      }
      try {
        const server = await fetchServerApplications();
        if (!active) return;

        // Extract only entries that have a showing with a scheduled date
        const mapped: Appointment[] = server
          .filter((s) => s.showing?.scheduledAt)
          .map((s) => ({
            id: s.showing!.serverId,
            listingId: s.listingId,
            listingTitle: s.listingTitle,
            listingImage: s.coverImage ?? FALLBACK_IMAGE,
            subcity: s.subcity,
            city: s.city,
            scheduledAt: Date.parse(s.showing!.scheduledAt!),
            type: 'property_viewing' as const,
            status: mapShowingStatusToAppointment(s.showing!.status),
            clientConfirmed: s.showing!.clientConfirmed,
            ownerConfirmed: s.showing!.ownerConfirmed,
            serverId: s.showing!.serverId,
          }));

        // Sort by scheduled date (soonest first for upcoming)
        mapped.sort((a, b) => a.scheduledAt - b.scheduledAt);
        setAppointments(mapped);
        setHydrated(true);
      } catch {
        if (active) setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  const getByStatus = useCallback(
    (status: AppointmentStatus) => appointments.filter((a) => a.status === status),
    [appointments],
  );

  const nextAppointment = appointments.find(
    (a) => a.status === 'upcoming' && a.scheduledAt > Date.now(),
  ) ?? null;

  return (
    <AppointmentsContext.Provider value={{ appointments, hydrated, getByStatus, nextAppointment }}>
      {children}
    </AppointmentsContext.Provider>
  );
}

export function useAppointments(): AppointmentsContextValue {
  const ctx = useContext(AppointmentsContext);
  if (!ctx) throw new Error('useAppointments must be used within an AppointmentsProvider');
  return ctx;
}
