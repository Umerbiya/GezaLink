import type React from 'react';
import { CalendarClock, MessageSquare, Phone, PhoneIncoming, StickyNote, Megaphone, Inbox, History } from 'lucide-react';
import type { TimelineEntry, TimelineKind } from './timeline';

export { buildTimeline, activityTitle, type TimelineEntry, type TimelineKind, type TimelineSources } from './timeline';

const ICON: Record<TimelineKind, React.ComponentType<{ className?: string }>> = {
  call: Phone,
  message: MessageSquare,
  note: StickyNote,
  owner_outreach: Megaphone,
  legacy_event: History,
  inquiry: Inbox,
  follow_up: CalendarClock,
};

function fmt(d: Date | string): string {
  return new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function ActivityTimeline({ entries, empty = 'Nothing recorded yet.' }: { entries: TimelineEntry[]; empty?: string }) {
  if (entries.length === 0) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-3">
      {entries.map((e) => {
        const Icon = ICON[e.kind] ?? PhoneIncoming;
        return (
          <li key={e.id} className="flex gap-3 text-sm">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium text-foreground">{e.title}</span>
                <span className="text-xs text-muted-foreground">{fmt(e.at)}{e.by ? ` · ${e.by}` : ''}</span>
              </div>
              {e.body ? <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{e.body}</p> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
