import type { BadgeTone } from '@/components/ui/badge';
import type { Application } from '@/types/application';

export interface StatusMeta {
  label: string;
  tone: BadgeTone;
}

/** Derives the tenant-facing status label + badge tone from an application. */
export function getApplicationStatusMeta(app: Application): StatusMeta {
  if (app.status === 'rejected') return { label: 'Rejected', tone: 'danger' };
  if (app.showing) {
    if (app.showing.ownerConfirmed && app.showing.clientConfirmed) {
      return { label: 'Showing confirmed', tone: 'brand' };
    }
    if (app.showing.clientConfirmed) return { label: 'Awaiting agent', tone: 'gold' };
    return { label: 'Showing requested', tone: 'gold' };
  }
  if (app.status === 'reviewed') return { label: 'Reviewed', tone: 'brand' };
  return { label: 'Pending review', tone: 'neutral' };
}
