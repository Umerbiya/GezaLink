'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createImportBatchAction, searchImportAgenciesAction } from '@Gezalink/api/modules/imports/actions';
import type { ImportAgencyHit } from '@Gezalink/api/modules/imports';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pill } from '@/components/finance/finance-bits';
import { importErrorText } from '@/lib/imports-console';

/** Why an account cannot be imported for, in words (the picker lists it last with this beside it). */
const INELIGIBLE_COPY: Record<string, string> = {
  owner_not_found: 'Account not found',
  owner_is_staff: 'A staff account',
  owner_not_active: 'Not active',
  owner_not_agency: 'Not an agency account',
  source_kind_unsupported: 'Not supported yet',
};

/** Step one of an import: find the agency account the listings will belong to. The Admin never becomes their owner. */
export function NewImportForm() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ImportAgencyHit[] | null>(null);
  const [chosen, setChosen] = useState<ImportAgencyHit | null>(null);
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [creating, startCreate] = useTransition();

  const search = () => {
    setMessage(null);
    startSearch(async () => {
      const res = await searchImportAgenciesAction({ q: q.trim() || null, limit: 10 });
      if (res.error) {
        setMessage(importErrorText(res.error));
        setHits(null);
        return;
      }
      setHits(res.data);
      setChosen((c) => (c && res.data.some((h) => h.profile_id === c.profile_id) ? c : null));
    });
  };

  const create = () => {
    if (!chosen) return;
    setMessage(null);
    startCreate(async () => {
      const res = await createImportBatchAction({ owner_id: chosen.profile_id, label: label.trim() || null });
      if (res.error) {
        setMessage(importErrorText(res.error));
        return;
      }
      router.push(`/admin/imports/${res.data.id}`);
    });
  };

  return (
    <div className="max-w-2xl space-y-6">
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">1. The agency</h2>
        <p className="text-sm text-muted-foreground">
          Every listing in this import will belong to this agency account. It is created as a draft; the agency reviews it and submits it through the normal
          steps, so nothing is billed, boosted or published by the import.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Business name, person, address or id" aria-label="Find an agency" />
          <Button type="submit" variant="outline" disabled={searching}>
            {searching ? 'Searching…' : 'Search'}
          </Button>
        </form>

        {hits !== null && hits.length === 0 ? <p className="text-sm text-muted-foreground">No agency account matches that.</p> : null}
        {hits && hits.length > 0 ? (
          <ul className="divide-y divide-border rounded-xl border border-border" role="radiogroup" aria-label="Agencies">
            {hits.map((h) => {
              const blocked = h.ineligible_reason !== null;
              const selected = chosen?.profile_id === h.profile_id;
              return (
                <li key={h.profile_id}>
                  <label className={`flex cursor-pointer items-center gap-3 px-4 py-3 ${blocked ? 'opacity-60' : 'hover:bg-muted/50'} ${selected ? 'bg-muted' : ''}`}>
                    <input
                      type="radio"
                      name="agency"
                      className="size-4"
                      checked={selected}
                      disabled={blocked}
                      onChange={() => setChosen(h)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{h.business_name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {h.full_name ?? 'No name'} · /agencies/{h.slug}
                        {h.import_batches > 0 ? ` · ${h.import_batches} earlier import${h.import_batches === 1 ? '' : 's'}` : ''}
                      </span>
                    </span>
                    {blocked ? <Pill tone="warning">{INELIGIBLE_COPY[h.ineligible_reason!] ?? 'Not available'}</Pill> : null}
                  </label>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">2. A name for this import (optional)</h2>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="For example: Bole portfolio, December" aria-label="Import label" />
      </section>

      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <Button onClick={create} disabled={!chosen || creating}>
        {creating ? 'Creating…' : chosen ? `Start an import for ${chosen.business_name}` : 'Choose an agency to continue'}
      </Button>
    </div>
  );
}
