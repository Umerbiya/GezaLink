'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { OfferQueueRow } from '@Gezalink/api/domain/offers';
import type { ScopeAdvisor } from '@Gezalink/api/domain/oversight';
import { Badge } from '@/components/ui/badge';
import { relativeAge } from '@/components/intake/intake-meta';
import { OFFER_STATE_LABEL, OFFER_STATE_VARIANT } from './offer-meta';
import { OFFERS_VIEW_LABEL, offersQuery, type OffersParams, type OffersView } from './offers-queue-meta';
import { Ghost, Inbox } from 'lucide-react';

/**
 *
 * The view and the scope are the URL's, so the page's scoped read is what you see;
 * this component only writes the query string. The scope filters are ANDed onto the
 * role's own scope on the server (`offerScopeFilterWhere`), so they can narrow and
 * never widen.
 */

const selectCls = 'h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground';
const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;

/** "3h ago" — kept out of the component body because it reads the clock. */
function ago(d: Date | string): string {
  return `${relativeAge(Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000)))} ago`;
}

const AWAITING_LABEL = { customer: 'Customer', property: 'Property side' } as const;

export function OffersQueue({
  rows,
  params,
  views,
  advisors,
  subCities,
  cities,
  showScope,
}: {
  rows: OfferQueueRow[];
  params: OffersParams;
  views: readonly OffersView[];
  advisors: ScopeAdvisor[];
  subCities: { id: string; name: string; city: string }[];
  cities: { id: string; name: string }[];
  /** Management only: the scope filter row. An advisor's queue is already just theirs. */
  showScope: boolean;
}) {
  const router = useRouter();
  const go = (patch: Partial<OffersParams>) => router.push(`/admin/offers${offersQuery({ ...params, ...patch })}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {views.map((v) => (
          <Link
            key={v}
            href={`/admin/offers${offersQuery({ ...params, view: v })}`}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              params.view === v
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            {OFFERS_VIEW_LABEL[v]}
          </Link>
        ))}
      </div>

      {showScope && (
        <div className="flex flex-wrap items-center gap-2">
          {cities.length > 1 && (
            <select aria-label="City" value={params.cityId ?? ''} onChange={(e) => go({ cityId: e.target.value || null })} className={selectCls}>
              <option value="">All cities</option>
              {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {subCities.length > 1 && (
            <select aria-label="Sub-city" value={params.subCityId ?? ''} onChange={(e) => go({ subCityId: e.target.value || null })} className={selectCls}>
              <option value="">All sub-cities</option>
              {subCities.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.city}</option>)}
            </select>
          )}
          {advisors.length > 0 && (
            <select aria-label="Advisor" value={params.advisorId ?? ''} onChange={(e) => go({ advisorId: e.target.value || null })} className={selectCls}>
              <option value="">Any advisor</option>
              {advisors.map((a) => <option key={a.id} value={a.id}>{a.fullName ?? 'Advisor'}</option>)}
            </select>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <Inbox className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">No offers here</p>
          <p className="text-xs text-muted-foreground">Nothing matches this view and scope.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-left text-xs font-medium text-muted-foreground">
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Listing</th>
                <th className="px-4 py-2.5">Amount</th>
                <th className="px-4 py-2.5">State</th>
                <th className="px-4 py-2.5">Waiting on</th>
                <th className="px-4 py-2.5">Advisor</th>
                <th className="px-4 py-2.5">Last move</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                  <td className="px-4 py-2.5">
                    <Link href={`/admin/offers/${o.id}`} className="font-medium text-foreground hover:underline">
                      {o.customer.name ?? 'Unnamed customer'}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="text-foreground">{o.listing.title}</div>
                    <div className="text-xs text-muted-foreground">{o.listing.subCity} · {o.listing.city}</div>
                  </td>
                  <td className="px-4 py-2.5 text-foreground">{ETB(o.currentAmount)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={OFFER_STATE_VARIANT[o.state] ?? 'outline'}>{OFFER_STATE_LABEL[o.state] ?? o.state}</Badge>
                      {o.ghost && (
                        <Badge className="border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400">
                          <Ghost className="mr-1 h-3 w-3" /> Gone quiet{o.callAttempts ? ` · ${o.callAttempts} call${o.callAttempts === 1 ? '' : 's'}` : ''}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">{o.awaiting ? AWAITING_LABEL[o.awaiting] : '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">{o.advisor.name ?? '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {ago(o.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= 500 && <p className="text-xs text-muted-foreground">Showing the 500 that have waited longest. Narrow the scope to see the rest.</p>}
    </div>
  );
}
