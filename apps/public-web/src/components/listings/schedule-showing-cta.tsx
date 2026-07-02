'use client';

import { useState } from 'react';
import { Drawer } from 'vaul';
import { Calendar, Clock, CheckCircle, Loader2 } from 'lucide-react';
import { requestShowing } from '@kiraylink/api/public/showings';

interface ScheduleShowingCTAProps {
  isAuthenticated: boolean;
  userRole?: string | null;
  listingId: string;
  existingLeadId: string | null;
  showDirectContact: boolean;
  hasActiveShowing: boolean;
}

export function ScheduleShowingCTA({
  isAuthenticated,
  userRole,
  listingId,
  existingLeadId,
  showDirectContact,
  hasActiveShowing,
}: ScheduleShowingCTAProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Form state
  const [dateStr, setDateStr] = useState('');
  const [timeSlot, setTimeSlot] = useState<'Morning (8–12)' | 'Afternoon (12–17)' | 'Evening (17–20)'>('Morning (8–12)');
  const [note, setNote] = useState('');

  // Visibility logic
  if (!isAuthenticated || userRole !== 'tenant') return null;
  
  // Need lead for above threshold
  const needsLead = !showDirectContact;
  if (needsLead && !existingLeadId) return null;

  if (hasActiveShowing || success) {
    return (
      <div className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-center text-sm font-bold text-zinc-800 shadow-sm">
        <CheckCircle size={18} /> Showing Requested
      </div>
    );
  }

  // Next 14 days
  const dateOptions = Array.from({ length: 14 }).map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i + 1); // Excludes today
    return {
      value: d.toISOString().split('T')[0],
      label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    };
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dateStr) {
      setError('Please select a date');
      return;
    }

    setIsLoading(true);
    setError(null);

    // Encode time slot in scheduled_at temporarily or use a fixed time. 
    // Prisma requires Date for scheduled_at. We will create a Date object based on time slot.
    const baseDate = new Date(dateStr);
    if (timeSlot.startsWith('Morning')) baseDate.setHours(9, 0, 0, 0);
    else if (timeSlot.startsWith('Afternoon')) baseDate.setHours(14, 0, 0, 0);
    else baseDate.setHours(18, 0, 0, 0);

    const res = await requestShowing({
      listing_id: listingId,
      scheduled_at: baseDate.toISOString(),
      tenant_note: `Preferred slot: ${timeSlot}. ${note}`.trim()
    });

    setIsLoading(false);

    if (res.error) {
      setError(res.error);
    } else {
      setSuccess(true);
      setIsOpen(false);
    }
  };

  return (
    <Drawer.Root open={isOpen} onOpenChange={setIsOpen}>
      <Drawer.Trigger asChild>
        <button
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-center text-sm font-bold text-white shadow-sm transition-colors hover:bg-indigo-700"
        >
          <Calendar size={18} /> Schedule a Showing
        </button>
      </Drawer.Trigger>

      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 overflow-hidden rounded-t-2xl bg-white shadow-xl outline-none sm:mx-auto sm:max-w-md sm:rounded-2xl"
        >
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <Drawer.Title className="text-lg font-bold text-slate-900">Schedule Showing</Drawer.Title>
              <Drawer.Close asChild>
                <button className="text-slate-400 hover:text-slate-600">&times;</button>
              </Drawer.Close>
            </div>

            <form onSubmit={handleSubmit} className="p-6">
              {error && (
                <div className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-600">
                  {error}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Select Date</label>
                  <select 
                    value={dateStr}
                    onChange={e => setDateStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-4 py-2 text-sm focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500"
                    required
                  >
                    <option value="" disabled>Choose a date...</option>
                    {dateOptions.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Preferred Time Slot</label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {['Morning (8–12)', 'Afternoon (12–17)', 'Evening (17–20)'].map(slot => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setTimeSlot(slot as any)}
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-colors ${
                          timeSlot === slot 
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700' 
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {slot.split(' ')[0]}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700">Any specific concerns? (Optional)</label>
                  <textarea 
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    rows={2}
                    placeholder="E.g., I want to check the water pressure."
                    className="w-full resize-none rounded-xl border border-slate-200 px-4 py-2 text-sm focus:border-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-500"
                  />
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <Drawer.Close asChild>
                  <button
                    type="button"
                    className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </Drawer.Close>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
                >
                  {isLoading ? <Loader2 size={16} className="animate-spin" /> : <Clock size={16} />}
                  Confirm Showing
                </button>
              </div>
            </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
