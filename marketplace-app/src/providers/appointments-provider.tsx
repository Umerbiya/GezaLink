import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';

import {
  isAppointmentExpired,
  matchesAppointmentFilter,
  type AppointmentFilter,
} from '@/lib/appointment-status';
import { useErrorRetry } from '@/hooks/use-error-retry';
import { classifyError, type AppErrorKind } from '@/lib/errors';
import { captureError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
import { fetchServerAppointments, type ServerAppointment } from '@/services/supabase/appointments-repo';
import { serverCancelShowing } from '@/services/supabase/showings-repo';
import type { Appointment, AppointmentRawStatus, AppointmentStatus } from '@/types/appointment';

interface AppointmentsContextValue {
  appointments: Appointment[];
  hydrated: boolean;
  /** Classified reason the last fetch failed and nothing loaded, or `null`. */
  errorKind: AppErrorKind | null;
  /** Returns appointments matching a list filter/tab (all / upcoming / expired / completed / cancelled). */
  getByFilter: (filter: AppointmentFilter) => Appointment[];
  /** Looks up a single appointment by its showing id (for the detail screen). */
  getById: (id: string) => Appointment | undefined;
  /** Returns the soonest upcoming appointment (for the Explore banner). */
  nextAppointment: Appointment | null;
  /** Awaitable reload (for pull-to-refresh). */
  reload: () => Promise<void>;
  /** Guarded retry for use with `ErrorView` — deduped/debounced, see `useErrorRetry`. */
  retry: () => void;
  retrying: boolean;
  /** Cancels a showing server-side and optimistically marks it cancelled locally. */
  cancelAppointment: (id: string) => Promise<void>;
}

const AppointmentsContext = createContext<AppointmentsContextValue | null>(null);

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=70';

const RAW_STATUSES: readonly AppointmentRawStatus[] = [
  'requested', 'dispatched', 'scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'bypassed',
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
    // requested / dispatched / scheduled / confirmed / in_progress are all still ahead.
    default:
      return 'upcoming';
  }
}

/** Maps a server appointment (a scheduled showing) to the app's Appointment model. */
function toAppointment(s: ServerAppointment): Appointment | null {
  if (!s.scheduledAt || !s.serverId) return null;
  const rawStatus = toRawStatus(s.status);
  return {
    id: s.serverId,
    listingId: s.listingId,
    listingTitle: s.listingTitle,
    listingImage: s.coverImage ?? FALLBACK_IMAGE,
    subcity: s.subcity,
    city: s.city,
    scheduledAt: Date.parse(s.scheduledAt),
    type: 'property_viewing',
    status: mapShowingStatusToAppointment(rawStatus),
    rawStatus,
    clientConfirmed: s.clientConfirmed,
    ownerConfirmed: s.ownerConfirmed,
    serverId: s.serverId,
    price: s.price,
    purpose: s.purpose,
  };
}

interface LoadResult {
  /** null means "keep whatever's currently loaded" — used on a failed reload. */
  appointments: Appointment[] | null;
  /** The raw caught error, or `null` on success — classified by the caller,
   * which has access to the live `isOnline` state this pure function doesn't. */
  error: unknown;
}

/** Pure fetch — no state, so it's safe to call from both the mount effect and reload. */
async function fetchAppointments(hasUser: boolean): Promise<LoadResult> {
  if (!hasUser) return { appointments: [], error: null };
  try {
    const server = await fetchServerAppointments();
    const byId = new Map<string, Appointment>();
    for (const s of server) {
      const a = toAppointment(s);
      // Dedupe by showing id so a FlatList keyed on `id` never sees a collision,
      // even if the feed ever returns the same showing twice.
      if (a && !byId.has(a.id)) byId.set(a.id, a);
    }
    const mapped = [...byId.values()].sort((a, b) => a.scheduledAt - b.scheduledAt);
    return { appointments: mapped, error: null };
  } catch (err) {
    return { appointments: null, error: err };
  }
}

/**
 * Reactive store of the tenant's appointments. Backed by the server showing_requests
 * via the `get_my_appointments` RPC (one row per showing). Only showings that have a
 * scheduled date are surfaced as appointments.
 */
export function AppointmentsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOnline } = useNetwork();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [errorKind, setErrorKind] = useState<AppErrorKind | null>(null);

  const applyResult = useCallback(
    (r: LoadResult) => {
      if (r.appointments !== null) setAppointments(r.appointments);
      if (r.error == null) {
        setErrorKind(null);
        return;
      }
      const kind = classifyError(r.error, isOnline);
      setErrorKind(kind);
      captureError(r.error, { provider: 'appointments', kind });
    },
    [isOnline],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const r = await fetchAppointments(!!user);
      if (!active) return;
      applyResult(r);
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const reload = useCallback(async () => {
    const r = await fetchAppointments(!!user);
    applyResult(r);
    setHydrated(true);
  }, [user, applyResult]);
  const { retry, retrying } = useErrorRetry(reload);

  const getByFilter = useCallback(
    (filter: AppointmentFilter) => appointments.filter((a) => matchesAppointmentFilter(a, filter)),
    [appointments],
  );

  const getById = useCallback(
    (id: string) => appointments.find((a) => a.id === id),
    [appointments],
  );

  // Retry automatically once connectivity is restored — see the equivalent
  // comment in listings-provider.tsx for why this is needed at all.
  useOnReconnect(() => {
    if (errorKind) retry();
  });

  const cancelAppointment = useCallback(async (id: string) => {
    await serverCancelShowing(id);
    setAppointments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: 'cancelled', rawStatus: 'cancelled' } : a)),
    );
  }, []);

  // `appointments` is sorted ascending by scheduledAt, so the first still-ahead
  // entry is the soonest one — no need to compare against the current time during
  // render. Expired viewings (scheduled day already past) are excluded so the
  // Explore "today's viewing" banner never resurfaces a stale appointment.
  const nextAppointment =
    appointments.find((a) => a.status === 'upcoming' && !isAppointmentExpired(a)) ?? null;

  return (
    <AppointmentsContext.Provider
      value={{
        appointments,
        hydrated,
        errorKind,
        getByFilter,
        getById,
        nextAppointment,
        reload,
        retry,
        retrying,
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
