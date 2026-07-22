import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';

import { useAuth } from '@/providers/auth-provider';
import { fetchServerApplications, type ServerApplication } from '@/services/supabase/applications-repo';
import { serverCancelShowing } from '@/services/supabase/showings-repo';
import type { Appointment, AppointmentRawStatus, AppointmentStatus } from '@/types/appointment';

interface AppointmentsContextValue {
  appointments: Appointment[];
  hydrated: boolean;
  /** True when the last fetch failed (offline / server error) and nothing loaded. */
  error: boolean;
  /** Returns appointments filtered by status. */
  getByStatus: (status: AppointmentStatus) => Appointment[];
  /** Looks up a single appointment by its showing id (for the detail screen). */
  getById: (id: string) => Appointment | undefined;
  /** Returns the soonest upcoming appointment (for the Explore banner). */
  nextAppointment: Appointment | null;
  /** Awaitable reload (for pull-to-refresh). */
  reload: () => Promise<void>;
  /** Cancels a showing server-side and optimistically marks it cancelled locally. */
  cancelAppointment: (id: string) => Promise<void>;
}

const AppointmentsContext = createContext<AppointmentsContextValue | null>(null);

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=70';

const RAW_STATUSES: readonly AppointmentRawStatus[] = [
  'requested', 'dispatched', 'confirmed', 'completed', 'cancelled', 'bypassed',
];

function toRawStatus(status: string): AppointmentRawStatus {
  return (RAW_STATUSES as readonly string[]).includes(status)
    ? (status as AppointmentRawStatus)
    : 'requested';
}

function mapShowingStatusToAppointment(status: AppointmentRawStatus): AppointmentStatus {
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

/** Narrows a server application to one with a schedulable showing, mapped to an Appointment. */
function toAppointment(s: ServerApplication): Appointment | null {
  const showing = s.showing;
  if (!showing?.scheduledAt || !showing.serverId) return null;
  const rawStatus = toRawStatus(showing.status);
  return {
    id: showing.serverId,
    listingId: s.listingId,
    listingTitle: s.listingTitle,
    listingImage: s.coverImage ?? FALLBACK_IMAGE,
    subcity: s.subcity,
    city: s.city,
    scheduledAt: Date.parse(showing.scheduledAt),
    type: 'property_viewing',
    status: mapShowingStatusToAppointment(rawStatus),
    rawStatus,
    clientConfirmed: showing.clientConfirmed,
    ownerConfirmed: showing.ownerConfirmed,
    serverId: showing.serverId,
    price: s.price,
    purpose: s.purpose,
  };
}

interface LoadResult {
  /** null means "keep whatever's currently loaded" — used on a failed reload. */
  appointments: Appointment[] | null;
  error: boolean;
}

/** Pure fetch — no state, so it's safe to call from both the mount effect and reload. */
async function fetchAppointments(hasUser: boolean): Promise<LoadResult> {
  if (!hasUser) return { appointments: [], error: false };
  try {
    const server = await fetchServerApplications();
    const mapped = server
      .map(toAppointment)
      .filter((a): a is Appointment => a !== null)
      .sort((a, b) => a.scheduledAt - b.scheduledAt);
    return { appointments: mapped, error: false };
  } catch {
    return { appointments: null, error: true };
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
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await fetchAppointments(!!user);
      if (!active) return;
      if (r.appointments !== null) setAppointments(r.appointments);
      setError(r.error);
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, [user]);

  const reload = useCallback(async () => {
    const r = await fetchAppointments(!!user);
    if (r.appointments !== null) setAppointments(r.appointments);
    setError(r.error);
    setHydrated(true);
  }, [user]);

  const getByStatus = useCallback(
    (status: AppointmentStatus) => appointments.filter((a) => a.status === status),
    [appointments],
  );

  const getById = useCallback(
    (id: string) => appointments.find((a) => a.id === id),
    [appointments],
  );

  const cancelAppointment = useCallback(async (id: string) => {
    await serverCancelShowing(id);
    setAppointments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: 'cancelled', rawStatus: 'cancelled' } : a)),
    );
  }, []);

  // `appointments` is sorted ascending by scheduledAt, so the first 'upcoming' entry
  // is the soonest one — no need to compare against the current time during render.
  const nextAppointment = appointments.find((a) => a.status === 'upcoming') ?? null;

  return (
    <AppointmentsContext.Provider
      value={{
        appointments,
        hydrated,
        error,
        getByStatus,
        getById,
        nextAppointment,
        reload,
        cancelAppointment,
      }}
    >
      {children}
    </AppointmentsContext.Provider>
  );
}

export function useAppointments(): AppointmentsContextValue {
  const ctx = useContext(AppointmentsContext);
  if (!ctx) throw new Error('useAppointments must be used within an AppointmentsProvider');
  return ctx;
}
