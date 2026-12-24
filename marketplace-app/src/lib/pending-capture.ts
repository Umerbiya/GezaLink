/**
 * Android may kill the app while the camera is open (a phone with little free memory does so every time). The photo survives in
 * `ImagePicker.getPendingResultAsync`, but the app restarts on Home and no longer knows who asked. So the screen is noted before the camera
 * opens, and on the next start the app goes back to it and hands it the photo. Pure: the storage and picker calls are in `services/camera.ts`.
 */

export type CaptureKind = 'listing' | 'receipt' | 'evidence' | 'chat';

export interface CaptureTarget {
  kind: CaptureKind;
  /** The listing, order or conversation id; for `evidence` the verification kind. */
  id: string;
}

/** A note older than this is from a session the person has moved on from. */
export const MAX_AGE_MS = 10 * 60 * 1000;

const PATHS: Record<CaptureKind, (id: string) => string> = {
  listing: (id) => `/my-listings/${id}/edit`,
  receipt: (id) => `/orders/${id}`,
  evidence: (id) => `/verification/${id}`,
  chat: (id) => `/inbox/${id}`,
};

export const screenFor = (target: CaptureTarget): string => PATHS[target.kind](target.id);

export const serializeTarget = (target: CaptureTarget, now: number): string => JSON.stringify({ ...target, at: now });

export function parseTarget(raw: string | null, now: number): CaptureTarget | null {
  if (!raw) return null;
  try {
    const { kind, id, at } = JSON.parse(raw) as { kind?: string; id?: unknown; at?: unknown };
    if (!kind || !(kind in PATHS) || typeof id !== 'string' || typeof at !== 'number') return null;
    return now - at > MAX_AGE_MS ? null : { kind: kind as CaptureKind, id };
  } catch {
    return null;
  }
}

export interface RecoveredAsset {
  uri: string;
  width?: number;
  height?: number;
  base64?: string | null;
  mimeType?: string;
}

let held: { target: CaptureTarget; assets: RecoveredAsset[] } | null = null;

export function holdRecovered(target: CaptureTarget, assets: RecoveredAsset[]): void {
  held = { target, assets };
}

/** The screen that asked takes its photo, once. */
export function takeRecovered(kind: CaptureKind, id: string): RecoveredAsset[] | null {
  if (!held || held.target.kind !== kind || held.target.id !== id) return null;
  const { assets } = held;
  held = null;
  return assets;
}
