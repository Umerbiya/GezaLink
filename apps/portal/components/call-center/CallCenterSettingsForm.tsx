'use client';

import React, { useState } from 'react';
import { updateSystemConfig, type CallCenterWorkingHours } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const DAYS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const DEFAULT_HOURS: CallCenterWorkingHours = {
  timezone: 'Africa/Addis_Ababa',
  start: '08:00',
  end: '18:00',
  days: [1, 2, 3, 4, 5, 6],
};

/**
 * Phase 7 (call center) — docs/callcenter/sep_25_implementationplan.md §5
 * Phase 7 item 4. Team-level shift hours only, super_admin-only (§8.2 0.6).
 * Display-only: this writes SystemConfiguration.call_center_working_hours,
 * which nothing else in the codebase reads yet — no intake gate, no SLA math
 * depends on it. Agents' own per-user notification preferences live on the
 * existing /admin/settings/account (Profile.notification_prefs), not here.
 */
export function CallCenterSettingsForm({ initial }: { initial: CallCenterWorkingHours | null }) {
  const base = initial ?? DEFAULT_HOURS;
  const [timezone, setTimezone] = useState(base.timezone);
  const [start, setStart] = useState(base.start);
  const [end, setEnd] = useState(base.end);
  const [days, setDays] = useState<Set<number>>(new Set(base.days));
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const toggleDay = (d: number) => {
    setDays((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (days.size === 0) {
      setMessage({ text: 'Select at least one working day.', type: 'error' });
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const { error } = await updateSystemConfig({
        call_center_working_hours: { timezone: timezone.trim(), start, end, days: [...days] },
      });
      if (error) {
        setMessage({ text: error.message || 'Failed to update working hours', type: 'error' });
      } else {
        setMessage({ text: 'Working hours updated.', type: 'success' });
      }
    } catch (err: any) {
      setMessage({ text: err.message || 'An unexpected error occurred', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="p-6 border border-border bg-card/50 rounded-xl space-y-5">
      {message && (
        <div className={`p-3 rounded-md text-sm ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
          {message.text}
        </div>
      )}

      <div className="space-y-2">
        <label className="block text-sm font-medium text-muted-foreground">Working days</label>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d) => (
            <button
              key={d.value}
              type="button"
              onClick={() => toggleDay(d.value)}
              className={cn(
                'h-9 min-w-[3.5rem] rounded-md border px-3 text-sm font-medium transition-colors',
                days.has(d.value)
                  ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-500'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label htmlFor="cc_start" className="block text-sm font-medium text-muted-foreground">Opens</label>
          <Input id="cc_start" type="time" value={start} onChange={(e) => setStart(e.target.value)} className="bg-background border-border" />
        </div>
        <div className="space-y-2">
          <label htmlFor="cc_end" className="block text-sm font-medium text-muted-foreground">Closes</label>
          <Input id="cc_end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="bg-background border-border" />
        </div>
      </div>

      <div className="space-y-2">
        <label htmlFor="cc_timezone" className="block text-sm font-medium text-muted-foreground">Timezone</label>
        <Input id="cc_timezone" type="text" value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Africa/Addis_Ababa" className="bg-background border-border" />
      </div>

      <div className="flex justify-end pt-2 border-t border-border">
        <Button type="submit" disabled={loading} className="bg-indigo-600 hover:bg-indigo-500 text-white min-w-[120px]">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Changes'}
        </Button>
      </div>
    </form>
  );
}
