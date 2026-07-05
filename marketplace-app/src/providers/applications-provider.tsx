import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import { useAuth } from '@/providers/auth-provider';
import {
  fetchServerApplications,
  type ServerApplication,
} from '@/services/supabase/applications-repo';
import {
  serverCancelShowing,
  serverConfirmShowing,
  serverRequestShowing,
} from '@/services/supabase/showings-repo';
import type {
  Application,
  ApplicationStatus,
  NewApplicationInput,
  ShowingRequest,
  ShowingStatus,
} from '@/types/application';

interface ApplicationsContextValue {
  applications: Application[];
  hydrated: boolean;
  addApplication: (input: NewApplicationInput) => void;
  getApplication: (id: string) => Application | undefined;
  requestShowing: (applicationId: string, preferredDate: string) => void;
  confirmShowing: (applicationId: string) => void;
  cancelShowing: (applicationId: string) => void;
  removeApplication: (id: string) => void;
}

const ApplicationsContext = createContext<ApplicationsContextValue | null>(null);

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=70';

function updateShowing(
  apps: Application[],
  applicationId: string,
  updater: (showing: ShowingRequest | undefined) => ShowingRequest | undefined,
): Application[] {
  return apps.map((app) =>
    app.id === applicationId ? { ...app, showing: updater(app.showing) } : app,
  );
}

// ── Server → local mapping (C3) ─────────────────────────────────────────────
function mapLeadStatus(status: string): ApplicationStatus {
  if (status === 'archived') return 'rejected';
  if (status === 'converted' || status === 'contacted') return 'reviewed';
  return 'pending';
}

function mapShowingStatus(status: string): ShowingStatus {
  switch (status) {
    case 'dispatched':
      return 'requested';
    case 'bypassed':
      return 'cancelled';
    case 'confirmed':
      return 'confirmed';
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'requested';
  }
}

function mapServerShowing(
  s: NonNullable<ServerApplication['showing']>,
  existing?: ShowingRequest,
): ShowingRequest {
  return {
    id: existing?.id ?? `show_srv_${s.serverId}`,
    serverId: s.serverId,
    requestedAt: existing?.requestedAt ?? (s.scheduledAt ? Date.parse(s.scheduledAt) : Date.now()),
    preferredDate: s.scheduledAt ? s.scheduledAt.slice(0, 10) : (existing?.preferredDate ?? ''),
    clientConfirmed: s.clientConfirmed,
    ownerConfirmed: s.ownerConfirmed,
    confirmedAt: existing?.confirmedAt,
    status: mapShowingStatus(s.status),
  };
}

function applyServer(existing: Application | undefined, s: ServerApplication): Application {
  return {
    id: existing?.id ?? `app_srv_${s.leadId}`,
    listingId: s.listingId,
    listingTitle: s.listingTitle,
    listingImage: s.coverImage ?? existing?.listingImage ?? FALLBACK_IMAGE,
    subcity: s.subcity,
    city: s.city,
    price: s.price,
    priceUnit: s.purpose === 'sale' ? 'sale' : 'month',
    submittedAt: Date.parse(s.submittedAt) || existing?.submittedAt || Date.now(),
    allowDirectCall: s.allowDirectCall,
    contactUnlocked: true,
    status: mapLeadStatus(s.status),
    showing: s.showing ? mapServerShowing(s.showing, existing?.showing) : existing?.showing,
  };
}

function mergeServerApplications(local: Application[], server: ServerApplication[]): Application[] {
  const localByListing = new Map(local.map((a) => [a.listingId, a]));
  const updated = local.map((a) => {
    const s = server.find((x) => x.listingId === a.listingId);
    return s ? applyServer(a, s) : a;
  });
  const additions = server
    .filter((s) => !localByListing.has(s.listingId))
    .map((s) => applyServer(undefined, s));
  return [...additions, ...updated].sort((a, b) => b.submittedAt - a.submittedAt);
}

/**
 * Reactive store of the tenant's applications. Backed by the server: the list is
 * loaded via `get_my_applications` (C3) for the signed-in user, and showings
 * persist to `showing_requests` (C2). `addApplication` optimistically inserts the
 * just-submitted lead in memory for instant feedback until the next server load.
 */
export function ApplicationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [applications, setApplications] = useState<Application[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const applicationsRef = useRef<Application[]>([]);

  useEffect(() => {
    applicationsRef.current = applications;
  }, [applications]);

  // Load the signed-in user's applications; clear them on sign-out.
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!user) {
        if (active) {
          setApplications([]);
          setHydrated(true);
        }
        return;
      }
      try {
        const server = await fetchServerApplications();
        if (active) {
          setApplications((prev) => mergeServerApplications(prev, server));
          setHydrated(true);
        }
      } catch {
        // Offline / RLS: keep any optimistic in-memory rows and render.
        if (active) setHydrated(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  const addApplication = useCallback((input: NewApplicationInput) => {
    setApplications((prev) => {
      const now = Date.now();
      const existing = prev.find((a) => a.listingId === input.listingId);
      if (existing) {
        const updated: Application = { ...existing, ...input, submittedAt: now, contactUnlocked: true };
        return [updated, ...prev.filter((a) => a.id !== existing.id)];
      }
      const created: Application = {
        ...input,
        id: `app_${now}`,
        submittedAt: now,
        contactUnlocked: true,
        status: 'pending',
      };
      return [created, ...prev];
    });
  }, []);

  const getApplication = useCallback(
    (id: string) => applications.find((a) => a.id === id),
    [applications],
  );

  const requestShowing = useCallback(
    (applicationId: string, preferredDate: string) => {
      const localId = `show_${Date.now()}`;
      setApplications((prev) =>
        updateShowing(prev, applicationId, () => ({
          id: localId,
          requestedAt: Date.now(),
          preferredDate,
          clientConfirmed: false,
          ownerConfirmed: false,
          status: 'requested',
        })),
      );
      if (user) {
        const app = applicationsRef.current.find((a) => a.id === applicationId);
        if (app) {
          serverRequestShowing(app.listingId, preferredDate)
            .then((res) => {
              setApplications((prev) =>
                updateShowing(prev, applicationId, (s) =>
                  s && s.id === localId
                    ? { ...s, serverId: res.showingId, ownerConfirmed: res.ownerConfirmed }
                    : s,
                ),
              );
            })
            .catch(() => {});
        }
      }
    },
    [user],
  );

  const confirmShowing = useCallback(
    (applicationId: string) => {
      const serverId = applicationsRef.current.find((a) => a.id === applicationId)?.showing?.serverId;
      setApplications((prev) =>
        updateShowing(prev, applicationId, (showing) =>
          showing ? { ...showing, clientConfirmed: true, confirmedAt: Date.now() } : showing,
        ),
      );
      if (user && serverId) void serverConfirmShowing(serverId).catch(() => {});
    },
    [user],
  );

  const cancelShowing = useCallback(
    (applicationId: string) => {
      const serverId = applicationsRef.current.find((a) => a.id === applicationId)?.showing?.serverId;
      setApplications((prev) => updateShowing(prev, applicationId, () => undefined));
      if (user && serverId) void serverCancelShowing(serverId).catch(() => {});
    },
    [user],
  );

  const removeApplication = useCallback((id: string) => {
    setApplications((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return (
    <ApplicationsContext.Provider
      value={{
        applications,
        hydrated,
        addApplication,
        getApplication,
        requestShowing,
        confirmShowing,
        cancelShowing,
        removeApplication,
      }}
    >
      {children}
    </ApplicationsContext.Provider>
  );
}

export function useApplications(): ApplicationsContextValue {
  const ctx = useContext(ApplicationsContext);
  if (!ctx) throw new Error('useApplications must be used within an ApplicationsProvider');
  return ctx;
}
