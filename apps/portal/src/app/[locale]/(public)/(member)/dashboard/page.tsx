import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AlertTriangle, Building2, Clock, FilePen, Hourglass, Plus, Radio, ShieldCheck, Smartphone } from 'lucide-react';
import { listMyBoostedListingIdsAction } from '@Gezalink/api/modules/billing/actions';
import { getDashboardOverviewAction, listMyListingsAction } from '@Gezalink/api/modules/listings/actions';
import { Link } from '@/i18n/navigation';
import { TrustBadges } from '@/components/badges/trust-badges';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { VerifyContactLink } from '@/components/marketplace/verify-contact-link';
import { EmptyState, PageHeader } from '@/components/marketplace/page-shell';
import { ListingsTable, type DashboardRow } from '@/components/dashboard/listings-table';
import { editHref, filterCount, FILTER_STATUSES, PAGE_SIZE, parseFilter, STATUS_FILTERS } from '@/lib/dashboard';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';
import { parseRejection } from '@/lib/rejection';
import { getFlags } from '@/lib/flags';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'dashboard' });
  return { title: pageTitle(t('title')), robots: PRIVATE_ROBOTS };
}

type SearchParams = { status?: string | string[]; q?: string | string[]; page?: string | string[] };

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  const t = await getTranslations({ locale, namespace: 'dashboard' });

  const filter = parseFilter(sp.status);
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim().slice(0, 100) ?? '';
  const page = Math.max(1, Number.parseInt((Array.isArray(sp.page) ? sp.page[0] : sp.page) ?? '1', 10) || 1);

  const overview = await getDashboardOverviewAction();
  // Lapsed session: hand off to the sign-in modal and come back here.
  if (overview.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard`);
  if (overview.error) return <EmptyState icon={AlertTriangle} tone="danger" title={t('errors.generic')} />;
  const o = overview.data;

  // One status filter chip can stand for several statuses, so the list is asked per status and merged by recency.
  const statuses = FILTER_STATUSES[filter];
  const lists = await Promise.all(
    (statuses.length ? statuses : [undefined]).map((status) =>
      listMyListingsAction({ status, q: q || undefined, limit: PAGE_SIZE * page + 1, offset: 0 }),
    ),
  );
  const merged = lists
    .flatMap((l) => (l.error ? [] : l.data.items))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .filter((r) => r.status !== 'archived');
  const total = filterCount(filter, o.counts);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows: DashboardRow[] = merged.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const needAction = o.attention.filter((a) => a.kind !== 'revision_waiting').length;
  const tiles = [
    { key: 'live', icon: Radio, value: o.counts.active + o.counts.under_offer, filter: 'active' as const },
    { key: 'inReview', icon: Hourglass, value: o.counts.pending_review + o.counts.pending_payment, filter: 'pending_review' as const },
    { key: 'drafts', icon: FilePen, value: o.counts.draft, filter: 'draft' as const },
    { key: 'needsAction', icon: AlertTriangle, value: needAction, filter: 'rejected' as const },
  ];
  const isAgency = o.account.account_type === 'agency';
  const hasDocBadge = o.account.trust_badges.some((b) => b === 'verified_owner' || b === 'verified_agency');
  const href = (over: Partial<{ status: string; page: number }>) => {
    const query = new URLSearchParams();
    const status = over.status ?? filter;
    if (status !== 'all') query.set('status', status);
    if (q) query.set('q', q);
    if ((over.page ?? 1) > 1) query.set('page', String(over.page));
    const s = query.toString();
    return `/dashboard${s ? `?${s}` : ''}`;
  };
  // Which rows offer Boost: all live ones while boosts are on sale, otherwise only those with a boost to manage.
  const flags = await getFlags();
  const boostedIds = flags.v2_billing && flags.v2_boosts ? [] : (await listMyBoostedListingIdsAction()).data ?? [];
  const canEdit = flags.v2_listing_wizard === true;
  const titleOf = (id: string, title: string) => title.trim() || t('untitled');

  return (
    <div>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          <>
            {isAgency ? (
              <Link href="/become-agency" className={buttonVariants({ variant: 'outline', size: 'md' })}>
                <Building2 aria-hidden /> {t('editAgency')}
              </Link>
            ) : (
              <Link href="/become-agency" className={buttonVariants({ variant: 'outline', size: 'md' })}>
                <Building2 aria-hidden /> {t('becomeAgency')}
              </Link>
            )}
            {canEdit && (
              <Link href="/dashboard/listings/new" className={buttonVariants({ size: 'md' })}>
                <Plus aria-hidden /> {t('createListing')}
              </Link>
            )}
          </>
        }
      />

      <div className="mt-6 space-y-3">
        {!canEdit && (
          <Alert>
            <Clock aria-hidden />
            <AlertTitle>{t('soonTitle')}</AlertTitle>
            <AlertDescription><p>{t('soonBody')}</p></AlertDescription>
          </Alert>
        )}
        {!o.account.phone_verified && (
          <Alert>
            <Smartphone aria-hidden />
            <AlertTitle>{t('account.phoneTitle')}</AlertTitle>
            <AlertDescription>
              <p>{t('account.phoneBody')}</p>
              <div className="mt-2"><VerifyContactLink /></div>
            </AlertDescription>
          </Alert>
        )}
        {flags.v2_verification && o.account.phone_verified && !hasDocBadge && o.total > 0 && (
          <Alert>
            <ShieldCheck aria-hidden />
            <AlertTitle>{t('account.verifyTitle')}</AlertTitle>
            <AlertDescription>
              <p>{isAgency ? t('account.verifyBodyAgency') : t('account.verifyBodyOwner')}</p>
              <div className="mt-2">
                <Link href="/account/verification" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('account.verifyLink')}</Link>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {o.account.trust_badges.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" aria-label={t('account.verified')}>
            <TrustBadges badges={o.account.trust_badges} />
          </div>
        )}
      </div>

      <section aria-label={t('overviewLabel')} className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((x) => (
          <Link
            key={x.key}
            href={href({ status: x.filter })}
            className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm outline-none transition-colors hover:border-brand/30 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
              <x.icon className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-2xl font-bold tabular-nums leading-none">{x.value}</span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">{t(`stats.${x.key}`)}</span>
            </span>
          </Link>
        ))}
      </section>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Clock className="size-4 text-brand-text" aria-hidden /> {t('expiringTitle')}</h2>
          {o.expiring_soon.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">{t('expiringNone')}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {o.expiring_soon.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  {canEdit ? (
                    <Link href={editHref(e.id)} className="min-w-0 truncate rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{titleOf(e.id, e.title)}</Link>
                  ) : (
                    <span className="min-w-0 truncate text-sm font-medium">{titleOf(e.id, e.title)}</span>
                  )}
                  <Badge variant={e.days_left <= 1 ? 'deal' : 'warning'}>{t('daysLeft', { days: e.days_left })}</Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold"><AlertTriangle className="size-4 text-gold-text" aria-hidden /> {t('attentionTitle')}</h2>
          {o.attention.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">{t('attentionNone')}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {o.attention.map((a) => {
                const parsed = a.kind === 'changes_requested' ? parseRejection(a.detail) : null;
                const reason = parsed ? (t.has(`reasons.${parsed.code}`) ? t(`reasons.${parsed.code}` as never) : parsed.code) : '';
                return (
                  <li key={`${a.kind}-${a.id}`} className="py-2">
                    {canEdit ? (
                      <Link href={editHref(a.id)} className="block rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{titleOf(a.id, a.title)}</Link>
                    ) : (
                      <span className="block text-sm font-medium">{titleOf(a.id, a.title)}</span>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t(`attention.${a.kind}`, { reason })}
                      {parsed?.note ? ` “${parsed.note}”` : ''}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="mt-8" aria-labelledby="my-listings-heading">
        <h2 id="my-listings-heading" className="sr-only">{t('table.caption')}</h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <nav aria-label={t('filtersLabel')}>
            <ul className="flex flex-wrap gap-1.5">
              {STATUS_FILTERS.map((f) => {
                const n = filterCount(f, o.counts);
                if (f !== 'all' && f !== filter && n === 0) return null;
                return (
                  <li key={f}>
                    <Link
                      href={href({ status: f })}
                      aria-current={f === filter ? 'page' : undefined}
                      className={cn(
                        buttonVariants({ variant: 'outline', size: 'sm' }),
                        'rounded-full',
                        f === filter && 'border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground',
                      )}
                    >
                      {t(`filters.${f}`)} <span className="tabular-nums opacity-80">{n}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <form action="" method="get" role="search" className="flex items-center gap-2">
            {filter !== 'all' && <Input type="hidden" name="status" value={filter} />}
            <Input name="q" defaultValue={q} controlSize="md" className="w-56" aria-label={t('searchLabel')} placeholder={t('searchPlaceholder')} />
            <Button type="submit" variant="outline" size="md">{t('searchLabel')}</Button>
          </form>
        </div>

        <div className="mt-4">
          {rows.length === 0 ? (
            o.total === 0 ? (
              <EmptyState
                icon={Plus}
                title={t('empty')}
                body={t('emptyBody')}
                action={canEdit ? <Link href="/dashboard/listings/new" className={buttonVariants({ size: 'md' })}>{t('createListing')}</Link> : undefined}
              />
            ) : (
              <EmptyState icon={AlertTriangle} tone="muted" title={t('noMatches')} body={t('noMatchesBody')} />
            )
          ) : (
            <ListingsTable canEdit={canEdit} rows={rows} boost={{ flags, boostedIds }} />
          )}
        </div>

        {pageCount > 1 && (
          <nav aria-label={t('table.caption')} className="mt-4 flex items-center justify-between">
            {page > 1 ? <Link href={href({ page: page - 1 })} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('pagePrev')}</Link> : <span />}
            <span className="text-sm text-muted-foreground">{t('pageOf', { page, count: pageCount })}</span>
            {page < pageCount ? <Link href={href({ page: page + 1 })} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('pageNext')}</Link> : <span />}
          </nav>
        )}
      </section>
    </div>
  );
}
