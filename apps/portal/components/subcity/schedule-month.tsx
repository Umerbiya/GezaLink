'use client';

import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { cn } from '@/lib/utils';
import { SLOT_META } from '@/components/subcity/field-ui';

interface Slot {
  date: string;
  slot_index: number;
  slot_type: string;
}

interface Rep {
  id: string;
  name: string;
  role: 'subcity_admin' | 'premium_broker';
  subcity_name: string | null;
  blocked: boolean;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ROLE_LABEL: Record<Rep['role'], string> = { subcity_admin: 'SubCity Admin', premium_broker: 'Premium Broker' };

export function ScheduleMonth({
  year,
  month,
  slots,
  blocked,
  reps = [],
  selectedRepId = null,
}: {
  year: number;
  month: number; // 0-indexed
  slots: Slot[];
  blocked: boolean;
  reps?: Rep[];
  selectedRepId?: string | null;
}) {
  const router = useRouter();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstOffset = (new Date(year, month, 1).getDay() + 6) % 7;

  const byDay: Record<string, Record<number, string>> = {};
  for (const s of slots) {
    (byDay[s.date] ??= {})[s.slot_index] = s.slot_type;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const userQuery = selectedRepId ? `&user=${selectedRepId}` : '';
  const go = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    router.push(`/dashboard/subcity/schedule?month=${d.getFullYear()}-${pad(d.getMonth() + 1)}${userQuery}`);
  };
  const pickRep = (id: string) => {
    const monthQ = `month=${year}-${pad(month + 1)}`;
    router.push(id ? `/dashboard/subcity/schedule?${monthQ}&user=${id}` : `/dashboard/subcity/schedule?${monthQ}`);
  };

  const cells: (number | null)[] = [...Array(firstOffset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  return (
    <div className="space-y-3">
      {reps.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rep-select" className="text-xs font-medium text-muted-foreground">
            Whose schedule
          </label>
          <select
            id="rep-select"
            value={selectedRepId ?? ''}
            onChange={(e) => pickRep(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground"
          >
            <option value="">My schedule</option>
            {reps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} — {ROLE_LABEL[r.role]}{r.subcity_name ? ` · ${r.subcity_name}` : ''}{r.blocked ? ' (blocked)' : ''}
              </option>
            ))}
          </select>
          {selectedRepId ? (
            <p className="text-xs text-muted-foreground">Read-only view. You can only edit your own schedule.</p>
          ) : null}
        </div>
      ) : null}

      {blocked ? (
        <div className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-amber-600">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className="text-xs">
            You are currently restricted from new showing assignments by City Admin. Existing showings are unaffected.
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-between">
        <button onClick={() => go(-1)} aria-label="Previous month" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h2 className="font-semibold text-foreground">
          {MONTHS[month]} {year}
        </h2>
        <button onClick={() => go(1)} aria-label="Next month" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div className="grid grid-cols-7">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1 text-center text-xs font-semibold text-muted-foreground">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (day === null) return <div key={`e${i}`} />;
          const key = `${year}-${pad(month + 1)}-${pad(day)}`;
          const dayMap = byDay[key] ?? {};
          return (
            <button
              key={key}
              onClick={() => router.push(`/dashboard/subcity/schedule/${key}${selectedRepId ? `?user=${selectedRepId}` : ''}`)}
              className="flex min-h-[52px] flex-col items-center gap-1 rounded-lg border border-border bg-card py-1.5 hover:bg-muted"
            >
              <span className="text-sm font-medium text-foreground">{day}</span>
              <span className="flex gap-0.5">
                {[1, 2, 3, 4].map((idx) => (
                  <span key={idx} className={cn('h-1.5 w-1.5 rounded-full', SLOT_META[dayMap[idx] ?? 'available'].dot)} />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
        {Object.entries(SLOT_META).map(([k, m]) => (
          <span key={k} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn('h-2.5 w-2.5 rounded-full', m.dot)} /> {m.label}
          </span>
        ))}
      </div>
    </div>
  );
}
