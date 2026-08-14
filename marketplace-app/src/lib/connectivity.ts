/**
 * Pure connectivity-state logic, kept free of React/RN/expo-network so it can be
 * unit-tested directly (see `connectivity.test.ts`) and reused by both the
 * provider and any future non-React consumer (e.g. an API interceptor).
 */

/**
 * - `online` — the OS has an active network interface AND has validated a real
 *   route to the internet.
 * - `no-connection` — no active network interface at all (airplane mode, no
 *   wifi/cell signal).
 * - `internet-unavailable` — an interface is up (e.g. wifi) but the OS has
 *   confirmed there is no internet behind it (captive portal, router with a
 *   dead upstream, etc). On iOS this state is unreachable in practice: the
 *   platform doesn't distinguish it from `isConnected` (see expo-network docs),
 *   so iOS devices only ever report `online` or `no-connection`.
 */
export type ConnectivityStatus = 'online' | 'no-connection' | 'internet-unavailable';

/**
 * Derives the coarse status from expo-network's raw fields.
 *
 * `isInternetReachable` is `undefined` for a brief window on Android right after
 * a network interface appears — the OS hasn't finished validating it yet. We
 * deliberately treat "unknown" the same as "reachable" (rather than as
 * unreachable) so a fresh connection doesn't flash an offline banner while
 * validation is still in flight; the listener re-fires once validation
 * completes and corrects the state if it turns out there's no real internet.
 */
export function deriveConnectivityStatus(
  isConnected: boolean | undefined,
  isInternetReachable: boolean | undefined,
): ConnectivityStatus {
  if (isConnected === false) return 'no-connection';
  if (isInternetReachable === false) return 'internet-unavailable';
  return 'online';
}
