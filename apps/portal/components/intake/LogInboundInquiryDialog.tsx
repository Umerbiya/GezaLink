'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { logInboundInquiry } from '@Gezalink/api/actions/inquiries';
import {
  CALL_DISPOSITIONS, CALL_DISPOSITION_LABELS, type CallDisposition,
} from '@Gezalink/api/call-disposition';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Loader2, PhoneIncoming } from 'lucide-react';
import {
  RequirementCriteriaFields, EMPTY_CRITERIA_DRAFT, criteriaFromDraft, type CriteriaDraft, type SubCityOption,
} from './RequirementCriteriaFields';
import { INBOUND_CHANNEL_OPTIONS, describeError } from './intake-meta';

/**
 * "New call / walk-in" (stage-3.md Phase 3.2): an agent takes a contact that
 * didn't come through the app and files it in one step.
 *
 * `logInboundInquiry` finds or creates the customer, optionally files their
 * requirement, and writes the inquiry — one transaction, because two agents
 * taking calls from the same number must not create two customers. The
 * requirement is only created when the agent says what the caller wants:
 * without criteria the inquiry stays open in the inbox for whoever picks it up,
 * which is the right outcome for "someone rang and hung up".
 */
export function LogInboundInquiryDialog({ subCities }: { subCities: SubCityOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<string>('phone_call');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [disposition, setDisposition] = useState<string>('');
  const [note, setNote] = useState('');
  const [describe, setDescribe] = useState(false);
  const [draft, setDraft] = useState<CriteriaDraft>(EMPTY_CRITERIA_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const reset = () => {
    setChannel('phone_call'); setPhone(''); setName(''); setDisposition(''); setNote('');
    setDescribe(false); setDraft(EMPTY_CRITERIA_DRAFT); setError(null);
  };

  const needsNote = disposition === 'connected';
  const canSubmit = !pending && phone.trim().length > 0 && (!needsNote || note.trim().length > 0);

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await logInboundInquiry({
        channel: channel as never,
        // WhatsApp and Telegram contacts arrive as a phone number or handle; the
        // agent types one field and the channel says what it is.
        phone: channel === 'telegram' ? null : phone,
        telegram: channel === 'telegram' ? phone : null,
        whatsapp: null,
        name: name.trim() || null,
        criteria: describe ? criteriaFromDraft(draft) : null,
        disposition: (disposition || null) as CallDisposition | null,
        note: note.trim() || null,
      });
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      const { inquiryId, requirementId } = res.data;
      setOpen(false);
      reset();
      // A filed requirement goes straight to qualifying; a bare inquiry opens the
      // handler, where the agent can finish identifying them.
      router.push(requirementId ? `/admin/requirements/${requirementId}` : `/admin/intake/inquiries/${inquiryId}`);
    });
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PhoneIncoming className="h-4 w-4" /> New call / walk-in
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Log a new contact</DialogTitle>
            <DialogDescription>
              A call, WhatsApp, Telegram message or walk-in. If we already know the number, they’re found — never duplicated.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">How did they reach us?</label>
                <select value={channel} onChange={(e) => setChannel(e.target.value)} disabled={pending} className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
                  {INBOUND_CHANNEL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-muted-foreground">{channel === 'telegram' ? 'Telegram handle' : 'Phone number'}</label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} disabled={pending} className="bg-background border-border font-mono" placeholder={channel === 'telegram' ? '@handle' : '09… or +251…'} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-sm font-medium text-muted-foreground">Name (if they gave it)</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} disabled={pending} className="bg-background border-border" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">How did the conversation go?</label>
              <div className="flex flex-wrap gap-2">
                {CALL_DISPOSITIONS.map((d) => (
                  <Button key={d} type="button" size="sm" variant={disposition === d ? 'default' : 'outline'} disabled={pending} onClick={() => setDisposition(disposition === d ? '' : d)}>
                    {CALL_DISPOSITION_LABELS[d]}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Note{needsNote ? ' (required for a connected call)' : ''}</label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} disabled={pending} className="bg-background" />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-muted/20 px-3 py-2.5">
              <input type="checkbox" checked={describe} onChange={(e) => setDescribe(e.target.checked)} className="h-4 w-4 accent-primary" />
              <span className="text-sm text-foreground">They told me what they’re looking for</span>
            </label>
            {describe && <RequirementCriteriaFields value={draft} onChange={setDraft} subCities={subCities} disabled={pending} />}

            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={!canSubmit}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Log contact
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
