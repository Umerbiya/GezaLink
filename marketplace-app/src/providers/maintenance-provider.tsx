import { createContext, type ReactNode, useCallback, useContext, useState } from 'react';

/** Build-time kill switch — flip via an EAS Update / env var to force every
 * client into the maintenance screen without shipping a new build. */
const BUILD_TIME_MAINTENANCE = process.env.EXPO_PUBLIC_MAINTENANCE_MODE === 'true';

interface MaintenanceContextValue {
  isMaintenanceMode: boolean;
  /** Any repo/provider whose request `classifyError`s to `'maintenance'` calls
   * this — maintenance is inherently app-wide, so a single failed screen
   * escalates to gating the whole app rather than showing its own local error. */
  reportMaintenance: () => void;
  /** Called on the gate's retry action, and by `ListingsProvider` after any
   * successful fetch — so the app recovers automatically the moment the
   * backend-reported flag clears, without requiring the build-time env var
   * (which can't change at runtime) to also be false. */
  clearMaintenance: () => void;
}

const MaintenanceContext = createContext<MaintenanceContextValue | null>(null);

/** Mounted once near the app root (`_layout.tsx`), below `NetworkProvider` and
 * above everything that can report a maintenance-classified error. */
export function MaintenanceProvider({ children }: { children: ReactNode }) {
  const [reported, setReported] = useState(false);
  const reportMaintenance = useCallback(() => setReported(true), []);
  const clearMaintenance = useCallback(() => setReported(false), []);

  const value: MaintenanceContextValue = {
    isMaintenanceMode: BUILD_TIME_MAINTENANCE || reported,
    reportMaintenance,
    clearMaintenance,
  };

  return <MaintenanceContext.Provider value={value}>{children}</MaintenanceContext.Provider>;
}

export function useMaintenance(): MaintenanceContextValue {
  const ctx = useContext(MaintenanceContext);
  if (!ctx) throw new Error('useMaintenance must be used within a MaintenanceProvider');
  return ctx;
}
