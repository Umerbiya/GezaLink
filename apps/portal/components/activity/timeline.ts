import { CHANNEL_LABEL } from '@/components/intake/intake-meta';

export type TimelineKind = 'call' | 'message' | 'note' | 'owner_outreach' | 'legacy_event' | 'inquiry' | 'follow_up';

export interface TimelineEntry {
  id: string;
  kind: TimelineKind;
  title: string;
  body: string | null;
  by: string | null;
  at: Date | string;
}

const DISPOSITION_LABEL: Record<string, string> = {
  connected: 'connected',
  no_answer: 'no answer',
  busy: 'busy',
  voicemail: 'voicemail',
};

export function activityTitle(a: { type: string; direction: string | null; disposition: string | null }): string {
  switch (a.type) {
    case 'call': {
      const dir = a.direction === 'inbound' ? 'Inbound call' : 'Outbound call';
      return a.disposition ? `${dir} · ${DISPOSITION_LABEL[a.disposition] ?? a.disposition}` : dir;
    }
    case 'message':
      return a.direction === 'inbound' ? 'Message received' : 'Message sent';
    case 'note':
      return 'Note';
    case 'owner_outreach':
      return 'Owner outreach';
    case 'legacy_event':
      return 'Earlier history';
    default:
      return a.type;
  }
}

export interface TimelineSources {
  activities?: Array<{
    id: string; type: string; direction: string | null; disposition: string | null;
    body: string | null; actorName: string | null; at: Date | string;
  }>;
  inquiries?: Array<{
    id: string; channel: string; listingTitle: string | null; message: string | null;
    outcome: string | null; at: Date | string;
  }>;
  followUps?: Array<{
    id: string; reason: string; status: string; dueAt: Date | string; notes: string | null; assignedTo: string | null;
  }>;
}

const OUTCOME_LABEL: Record<string, string> = {
  linked: 'linked to a customer',
  unreachable: 'unreachable',
  spam: 'spam',
  expired: 'expired',
};

/** Newest first. Follow-ups sort by when they were due, which is when they matter. */
export function buildTimeline(src: TimelineSources): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (const a of src.activities ?? []) {
    out.push({
      id: `a:${a.id}`,
      kind: (['call', 'message', 'note', 'owner_outreach', 'legacy_event'].includes(a.type) ? a.type : 'note') as TimelineKind,
      title: activityTitle(a),
      body: a.body,
      by: a.actorName,
      at: a.at,
    });
  }
  for (const i of src.inquiries ?? []) {
    const outcome = i.outcome ? ` · ${OUTCOME_LABEL[i.outcome] ?? i.outcome}` : ' · open';
    out.push({
      id: `i:${i.id}`,
      kind: 'inquiry',
      title: `${CHANNEL_LABEL[i.channel] ?? i.channel}${i.listingTitle ? ` — ${i.listingTitle}` : ''}${outcome}`,
      body: i.message,
      by: null,
      at: i.at,
    });
  }
  for (const f of src.followUps ?? []) {
    out.push({
      id: `f:${f.id}`,
      kind: 'follow_up',
      title: `Follow-up (${f.status}) · ${f.reason.replace(/_/g, ' ')}`,
      body: f.notes,
      by: f.assignedTo,
      at: f.dueAt,
    });
  }
  return out.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
}

