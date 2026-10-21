import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { getMyProfile } from '@Gezalink/api';
import { getRequirementDetail } from '@Gezalink/api/actions/requirements';
import { getIntakeSubCities } from '@Gezalink/api/actions/intake';
import { getCustomer360 } from '@Gezalink/api/actions/customers';
import {
  getActivityTimeline, getMatchingListings, getRequirementFollowUps, getShortlist,
} from '@Gezalink/api/actions/advisor';
import { getShowings } from '@Gezalink/api/actions/showings';
import { getOffersQueue } from '@Gezalink/api/actions/offers';
import { getGuestOfferLinks } from '@Gezalink/api/actions/guest-offers';
import { BackButton } from '@/components/ui/back-button';
import { WORKSPACE_TABS } from '@/components/advisor/advisor-meta';
import { WorkspaceHeader, type SiblingRequirement } from '@/components/requirements/WorkspaceHeader';
import { OverviewTab } from '@/components/requirements/OverviewTab';
import { MatchingTab } from '@/components/requirements/MatchingTab';
import { ShowingsTab } from '@/components/requirements/ShowingsTab';
import { OffersTab } from '@/components/requirements/OffersTab';
import { ActivityTab } from '@/components/requirements/ActivityTab';
import { FollowUpsTab } from '@/components/requirements/FollowUpsTab';
import { TAB_LABEL, parseTab } from '@/components/requirements/requirement-meta';
import { customerRequirementSummary } from '@/components/customers/customer-meta';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Requirement | Gezalink Portal' };

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}

function Failed({ what, message }: { what: string; message?: string }) {
  return <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Failed to load {what}: {message}</div>;
}

/**
 * The requirement workspace (stage-3.md Phase 3.4): header, then one tab at a
 * time. `?tab=` is the dashboard's deep link; an unknown or missing value is
 * `overview` (`parseTab`).
 *
 * Only the **active tab's** data is read — the dashboard links straight to the
 * tab that clears a row, so loading all six on every visit would be five reads
 * nobody looks at. Access is the actions': every read asks the permission matrix
 * against the real row, and what a button offers comes from `detail.can`, which
 * is the matrix's answer for *this* viewer on *this* requirement.
 */
export default async function RequirementPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const tab = parseTab((await searchParams).tab);

  const [{ data: viewer }, res] = await Promise.all([getMyProfile(), getRequirementDetail(id)]);
  if (!viewer) redirect('/auth/login');
  if (res.error?.code === 'FORBIDDEN') redirect('/admin');
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error || !res.data) return <Failed what="the requirement" message={res.error?.message} />;
  const detail = res.data;
  const closed = detail.closed !== null;

  // Sibling requirements, for "Merge into…" and "Move to requirement…".
  let siblings: SiblingRequirement[] = [];
  if ((detail.can.merge || detail.can.moveListing) && !closed) {
    const c = await getCustomer360(detail.customer.id);
    siblings = (c.data?.requirements ?? [])
      .filter((r) => r.live && r.id !== detail.id)
      .map((r) => ({ id: r.id, label: customerRequirementSummary(r), status: r.status }));
  }

  let body: React.ReactNode;
  switch (tab) {
    case 'matching': {
      const [shortlist, matches] = await Promise.all([
        getShortlist(id),
        closed ? Promise.resolve({ data: [], error: null }) : getMatchingListings(id),
      ]);
      if (shortlist.error || !shortlist.data) return <Failed what="the shortlist" message={shortlist.error?.message} />;
      body = (
        <MatchingTab
          requirementId={id}
          shortlist={shortlist.data}
          matches={matches.data ?? []}
          can={{ shortlist: detail.can.shortlist, resolveListerTask: detail.can.resolveListerTask, moveListing: detail.can.moveListing }}
          siblings={siblings}
          closed={closed}
        />
      );
      break;
    }
    case 'showings': {
      const [showings, shortlist] = await Promise.all([getShowings({ requirementId: id }), getShortlist(id)]);
      if (showings.error || !showings.data) return <Failed what="the showings" message={showings.error?.message} />;
      body = (
        <ShowingsTab
          requirementId={id}
          showings={showings.data}
          shortlist={shortlist.data ?? []}
          can={{
            book: detail.can.bookShowing, assignExecutor: detail.can.assignExecutor,
            reschedule: detail.can.rescheduleShowing, cancel: detail.can.cancelShowing,
          }}
          viewerId={viewer.id}
          closed={closed}
        />
      );
      break;
    }
    case 'offers': {
      const [offers, shortlist] = await Promise.all([getOffersQueue(null, { requirementId: id }), getShortlist(id)]);
      if (offers.error || !offers.data) return <Failed what="the offers" message={offers.error?.message} />;
      // Link state for guest drafts (expiry, resend, cancel); a failed read only hides those controls.
      const guestLinks = detail.can.guestOffer && offers.data.some((o) => o.state === 'draft')
        ? Object.fromEntries(((await getGuestOfferLinks(id)).data ?? []).map((l) => [l.offerId, { expiresAt: l.expiresAt, live: l.live }]))
        : undefined;
      body = (
        <OffersTab
          requirementId={id}
          offers={offers.data}
          listings={(shortlist.data ?? [])
            .filter((s) => s.status !== 'rejected' && s.status !== 'unavailable')
            .map((s) => ({ listingId: s.listingId, title: s.title }))}
          defaults={{ occupantCount: detail.criteria.occupantCount, moveInFrom: detail.criteria.moveInFrom, amount: detail.criteria.budgetMax }}
          can={{ draft: detail.can.draftOffer, guestOffer: detail.can.guestOffer, submit: detail.can.submitOffer, respondForCustomer: detail.can.respondForCustomer }}
          closed={closed}
          guestLinks={guestLinks}
        />
      );
      break;
    }
    case 'activity': {
      const timeline = await getActivityTimeline({ kind: 'requirement', requirementId: id });
      if (timeline.error || !timeline.data) return <Failed what="the activity" message={timeline.error?.message} />;
      body = <ActivityTab requirementId={id} customerId={detail.customer.id} activities={timeline.data} canLog={detail.can.logActivity && !closed} />;
      break;
    }
    case 'follow-ups': {
      const rows = await getRequirementFollowUps(id);
      if (rows.error || !rows.data) return <Failed what="the follow-ups" message={rows.error?.message} />;
      body = <FollowUpsTab requirementId={id} rows={rows.data} canSchedule={detail.can.scheduleFollowUp && !closed} />;
      break;
    }
    default: {
      const subCities = await getIntakeSubCities();
      body = <OverviewTab detail={detail} subCities={subCities.data ?? []} />;
    }
  }

  const backHref = viewer.role === 'advisor' ? '/admin/requirements' : viewer.role === 'intake_agent' ? '/admin/intake' : `/admin/customers/${detail.customer.id}`;
  const backLabel = viewer.role === 'advisor' ? 'My Requirements' : viewer.role === 'intake_agent' ? 'Intake' : 'Customer';

  return (
    <div className="mx-auto max-w-6xl space-y-5 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <BackButton href={backHref} label={backLabel} />
      <WorkspaceHeader detail={detail} siblings={siblings} />

      <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label="Requirement sections">
        {WORKSPACE_TABS.map((t) => (
          <Link
            key={t}
            href={t === 'overview' ? `/admin/requirements/${id}` : `/admin/requirements/${id}?tab=${t}`}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              t === tab ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            aria-current={t === tab ? 'page' : undefined}
          >
            {TAB_LABEL[t]}
          </Link>
        ))}
      </nav>

      {body}
    </div>
  );
}
