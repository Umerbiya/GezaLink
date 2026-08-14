import { describe, expect, it } from '@jest/globals';

import { deriveConnectivityStatus } from '@/lib/connectivity';

describe('deriveConnectivityStatus', () => {
  it('reports no-connection when there is no active interface', () => {
    expect(deriveConnectivityStatus(false, false)).toBe('no-connection');
    expect(deriveConnectivityStatus(false, undefined)).toBe('no-connection');
    // isConnected wins even if a stale isInternetReachable=true lingers.
    expect(deriveConnectivityStatus(false, true)).toBe('no-connection');
  });

  it('reports internet-unavailable when connected but not validated', () => {
    expect(deriveConnectivityStatus(true, false)).toBe('internet-unavailable');
  });

  it('reports online when connected and validated', () => {
    expect(deriveConnectivityStatus(true, true)).toBe('online');
  });

  it('treats an unresolved reachability check as online, not offline', () => {
    // Android's validation window: isConnected flips true before isInternetReachable
    // is known. Assume online rather than flashing an offline banner.
    expect(deriveConnectivityStatus(true, undefined)).toBe('online');
  });

  it('treats the fully-unknown initial state as online', () => {
    expect(deriveConnectivityStatus(undefined, undefined)).toBe('online');
  });
});
