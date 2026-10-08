'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Calendar, CircleAlert, Headset, Phone, Search, Tag } from 'lucide-react';
import { cancelMyRequirement } from '@Gezalink/api/public/requirements';
import {
  isRequirementOpen,
  sortRequirements,
  summarizeRequirement,
  type MyRequirement,
  type RequirementStatus,
} from '@Gezalink/api/public/requirements-core';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn, timeAgo } from '@/lib/utils';
import { groupThousands } from '@/lib/offer-status';

/**
 * "My property requests" — the customer's view of their requirements (plan 3.7).
 * Each card says what they asked for, how it is going, who their advisor is, and how
 * many showings and offers hang off it. The customer can cancel a request that is
 * still open; the server cascades that to its open offers, showings and follow-ups
 * and tells the advisor.
 */

const GOLD = 'bg-gold-bg text-gold';
const BRAND = 'bg-brand text-primary-foreground';
const MUTED = 'bg-muted text-muted-foreground';

const STATUS_TONE: Record<RequirementStatus, string> = {
  new: MUTED,
  qualifying: MUTED,
  active: BRAND,
  paused: GOLD,
  fulfilled: BRAND,
  cancelled: MUTED,
  expired: MUTED,
};

/** The money is a decimal string; drop a bare `.00` rather than round through a float. */
const etb = (v: string) => groupThousands(v.replace(/\.0+$/, ''));

type Translator = ReturnType<typeof useTranslations<'requests'>>;

function summaryLine(t: Translator, r: MyRequirement): string {
  const s = summarizeRequirement(r);
  const parts: string[] = [];

  if (s.propertyType || s.purpose) {
    parts.push(
      t('summary.what', {
        type: s.propertyType ? t(`type.${s.propertyType}`) : t('type.any'),
        purpose: s.purpose ?? 'none',
      }),
    );
  }
  if (s.bedrooms) parts.push(t('summary.beds', { count: s.bedrooms }));
  if (s.places.length) parts.push(s.places.join(', '));
  if (s.budget) {
    const { min, max } = s.budget;
    parts.push(
      min && max
        ? t('summary.budgetRange', { min: etb(min), max: etb(max) })
        : max
          ? t('summary.budgetMax', { max: etb(max) })
          : t('summary.budgetMin', { min: etb(min!) }),
    );
  }
  return parts.join(' · ') || t('summary.none');
}

function Count({ icon: Icon, href, label }: { icon: typeof Tag; href: string; label: string }) {
  return (
    <Link href={href} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <Icon className="size-3.5" /> {label}
    </Link>
  );
}

function RequestCard({
  request,
  onCancelled,
}: {
  request: MyRequirement;
  onCancelled: (id: string) => void;
}) {
  const t = useTranslations('requests');
  const recoverSession = useSessionRecovery();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = isRequirementOpen(request.status);
  const advisor = request.advisor;
  const advisorFirstName = advisor?.name.trim().split(/\s+/)[0];

  // Split from the click handler so the post-re-auth replay does not re-prompt: the
  // customer already confirmed before the session drift was discovered.
  const confirmedCancel = async () => {
    setBusy(true);
    setError(null);
    const res = await cancelMyRequirement(request.id);
    if (recoverSession(res, () => void confirmedCancel())) {
      setBusy(false);
      return;
    }
    setBusy(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    onCancelled(request.id);
  };

  return (
    <li className={cn('rounded-xl border border-border p-4', !open && 'bg-muted/30')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{summaryLine(t, request)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('sentAgo', { when: timeAgo(request.createdAt) })}
          </p>
        </div>
        <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_TONE[request.status])}>
          {t(`status.${request.status}`)}
        </span>
      </div>

      <p className="mt-2 text-sm text-muted-foreground">
        {open ? t(`statusBody.${request.status}`) : t(`closeReason.${request.closeReason ?? 'other'}`)}
      </p>

      {advisor ? (
        <div className="mt-3 flex items-center gap-3 rounded-lg bg-brand-light p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-primary-foreground">
            <Headset className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t('advisorTitle', { name: advisorFirstName ?? advisor.name })}</p>
            <p className="text-xs text-muted-foreground">{t('advisorBody')}</p>
          </div>
          {advisor.phone && open && (
            <a
              href={`tel:${advisor.phone}`}
              aria-label={t('callAdvisor', { name: advisorFirstName ?? advisor.name })}
              className="grid size-9 shrink-0 place-items-center rounded-full border border-brand/30 text-brand hover:bg-background"
            >
              <Phone className="size-4" />
            </a>
          )}
        </div>
      ) : (
        open && <p className="mt-3 text-xs text-muted-foreground">{t('noAdvisorYet')}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {request.totalShowings > 0 && (
          <Count
            icon={Calendar}
            href="/appointments"
            label={t('showings', { open: request.openShowings, total: request.totalShowings })}
          />
        )}
        {request.totalOffers > 0 && (
          <Count
            icon={Tag}
            href="/offers"
            label={t('offers', { open: request.openOffers, total: request.totalOffers })}
          />
        )}
        {request.shortlistedListings > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Search className="size-3.5" /> {t('shortlisted', { count: request.shortlistedListings })}
          </span>
        )}
        {open && (
          <button
            type="button"
            disabled={busy}
            className="ml-auto text-xs font-medium text-muted-foreground underline hover:text-foreground disabled:opacity-50"
            onClick={() => {
              if (window.confirm(t('cancelConfirm'))) void confirmedCancel();
            }}
          >
            {busy ? t('cancelling') : t('cancel')}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </li>
  );
}

export function MyRequestsList({
  initialItems,
  initialError,
}: {
  initialItems: MyRequirement[];
  initialError: boolean;
}) {
  const t = useTranslations('requests');
  const [items, setItems] = useState<MyRequirement[]>(initialItems);

  // The server moved it to `cancelled` / `customer_cancelled`; mirror that locally so
  // the card closes without a refetch (the next navigation re-reads the truth).
  const markCancelled = (id: string) =>
    setItems((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: 'cancelled',
              closeReason: 'customer_cancelled',
              closedAt: new Date().toISOString(),
              openOffers: 0,
              openShowings: 0,
            }
          : r,
      ),
    );

  // A failed read must never look like "no requests yet".
  if (initialError && items.length === 0) {
    return (
      <div className="mt-6 grid place-items-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-brand-light text-brand">
          <CircleAlert className="size-7" />
        </span>
        <p className="text-lg font-medium">{t('errorTitle')}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t('errorBody')}</p>
        <Button className="mt-1" onClick={() => window.location.reload()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
        <Search className="size-10 text-muted-foreground" />
        <p className="mt-4 text-lg font-medium">{t('emptyTitle')}</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('emptyBody')}</p>
        <Link href="/listings" className="mt-4 text-sm font-medium text-primary hover:underline">
          {t('browse')}
        </Link>
      </div>
    );
  }

  return (
    <ul className="mt-6 space-y-3">
      {sortRequirements(items).map((r) => (
        <RequestCard key={r.id} request={r} onCancelled={markCancelled} />
      ))}
    </ul>
  );
}
