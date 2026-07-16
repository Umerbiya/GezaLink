'use client';

import { blockScheduleSlot, rescheduleFieldShowing, unblockScheduleSlot } from '@Gezalink/api';
import { AlertTriangle, MessageCircle, PhoneCall, PlayCircle, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { OUTCOME_META, SLOT_META } from '@/components/subcity/field-ui';

const SLOTS = [
  { index: 1, label: '06:00 – 09:00' },
  { index: 2, label: '09:00 – 12:00' },
  { index: 3, label: '14:00 – 17:00' },
  { index: 4, label: '17:00 – 20:00' },
];

interface Slot {
  id: string;
  slot_index: number;
  slot_type: string;
  showing_request_id: string | null;
  property_title: string | null;
  tenant_name: string | null;
  tenant_phone: string | null;
  lead_ref: string | null;
  outcome: string | null;
}

function waLink(phone: string) {
  const intl = phone.replace(/[^\d]/g, '').replace(/^0/, '251');
  return `https://wa.me/${intl}`;
}

export function DailyDetail({ date, rows, blocked, readOnly = false }: { date: string; rows: Slot[]; blocked: boolean; readOnly?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reschedule, setReschedule] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const merged = SLOTS.map((cfg) => {
    const row = rows.find((r) => r.slot_index === cfg.index);
    return { cfg, slot: row ?? ({ slot_type: 'available', slot_index: cfg.index } as Slot) };
  });

  const act = (fn: () => Promise<{ error: { message: string } | null }>) => {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (res.error) setError(res.error.message);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      {blocked ? (
        <div className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-amber-600">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className="text-xs">City Admin has paused new showing assignments. Existing showings below are unaffected.</p>
        </div>
      ) : null}

      {merged.map(({ cfg, slot }) => {
        const meta = SLOT_META[slot.slot_type] ?? SLOT_META.available;
        return (
          <Card key={cfg.index} className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">{cfg.label}</span>
              <span className={cn('flex items-center gap-1.5 text-sm font-medium', meta.text)}>
                <span className={cn('h-2.5 w-2.5 rounded-full', meta.dot)} />
                {slot.slot_type === 'completed' && slot.outcome ? OUTCOME_META[slot.outcome]?.label ?? meta.label : meta.label}
              </span>
            </div>

            {!readOnly && slot.slot_type === 'available' ? (
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1" disabled={pending} onClick={() => act(() => blockScheduleSlot(date, cfg.index, 'personal_time'))}>
                  Block as Personal
                </Button>
                <Button variant="outline" className="h-11 flex-1" disabled={pending} onClick={() => act(() => blockScheduleSlot(date, cfg.index, 'company_activity'))}>
                  Block as Company
                </Button>
              </div>
            ) : null}

            {!readOnly && (slot.slot_type === 'personal_time' || slot.slot_type === 'company_activity') && slot.id ? (
              <Button variant="ghost" className="h-11 w-full" disabled={pending} onClick={() => act(() => unblockScheduleSlot(slot.id))}>
                Remove Block
              </Button>
            ) : null}

            {slot.slot_type === 'showing_scheduled' ? (
              <div className="space-y-3 rounded-lg bg-muted/50 p-3">
                <div className="text-sm">
                  <p className="font-medium text-foreground">{slot.property_title}</p>
                  {slot.lead_ref ? <p className="text-xs text-muted-foreground">Lead {slot.lead_ref}</p> : null}
                  <p className="mt-1 text-muted-foreground">Tenant: {slot.tenant_name ?? '—'}</p>
                </div>
                {slot.tenant_phone ? (
                  <div className="flex gap-2">
                    <a href={`tel:${slot.tenant_phone}`} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border text-sm font-medium">
                      <PhoneCall className="h-4 w-4" /> Call
                    </a>
                    <a href={waLink(slot.tenant_phone)} target="_blank" rel="noreferrer" className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border text-sm font-medium">
                      <MessageCircle className="h-4 w-4" /> WhatsApp
                    </a>
                  </div>
                ) : null}
                {!readOnly ? (
                  <div className="flex gap-2">
                    <Button className="h-11 flex-1" onClick={() => router.push(`/dashboard/schedule/showings/${slot.showing_request_id}`)}>
                      <PlayCircle className="h-4 w-4" /> Start Showing
                    </Button>
                    <Button variant="outline" className="h-11 flex-1" onClick={() => setReschedule(slot)}>
                      <RefreshCw className="h-4 w-4" /> Reschedule
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {slot.slot_type === 'completed' ? (
              <p className="text-sm text-muted-foreground">
                {slot.property_title ?? 'Showing conducted'}
                {slot.outcome ? ` · ${OUTCOME_META[slot.outcome]?.emoji ?? ''} ${OUTCOME_META[slot.outcome]?.label ?? ''}` : ''}
              </p>
            ) : null}
          </Card>
        );
      })}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <RescheduleDialog slot={reschedule} onClose={() => setReschedule(null)} onDone={() => { setReschedule(null); router.refresh(); }} />
    </div>
  );
}

function RescheduleDialog({ slot, onClose, onDone }: { slot: Slot | null; onClose: () => void; onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  const [day, setDay] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return d.toISOString().slice(0, 10);
  });

  const pick = (slotIndex: number) => {
    if (!slot?.showing_request_id) return;
    setError(null);
    startTransition(async () => {
      const res = await rescheduleFieldShowing(slot.showing_request_id!, day, slotIndex);
      if (res.error) setError(res.error.message);
      else onDone();
    });
  };

  return (
    <Dialog open={!!slot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reschedule showing</DialogTitle>
          <DialogDescription>Pick a new day and an available time slot. The tenant is notified automatically.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1">
          {days.map((d) => (
            <button
              key={d}
              onClick={() => setDay(d)}
              className={cn('h-9 shrink-0 rounded-full border px-3 text-sm', d === day ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}
            >
              {new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {SLOTS.map((s) => (
            <Button key={s.index} variant="outline" className="h-11 w-full" disabled={pending} onClick={() => pick(s.index)}>
              {s.label}
            </Button>
          ))}
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
