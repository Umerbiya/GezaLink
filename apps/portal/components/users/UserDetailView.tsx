import { ListingRefText } from '@/components/listing-ref-text';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { UserDetail } from '@Gezalink/api/modules/identity';
import type { OrderStatusValue } from '@Gezalink/api/modules/billing';

import { Empty, OrderStatusPill, Pill } from '@/components/finance/finance-bits';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RoleBadge, UserAvatar, formatDateShort, ACCOUNT_TYPE_LABELS, PROFILE_STATUS_LABELS } from '@/components/users/user-meta';
import { money, when } from '@/lib/finance';
import {
  LISTING_REPORT_STATUS_LABEL,
  MESSAGE_REPORT_STATUS_LABEL,
  SUBSCRIPTION_STATUS_LABEL,
  TRUST_BADGE_LABEL,
  VERIFICATION_KIND_LABEL,
  VERIFICATION_STATUS_LABEL,
  auditDetail,
  auditLabel,
} from '@/lib/users-console';

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-5" aria-label={title}>
      <div>
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{children}</dd>
    </div>
  );
}

const None = () => <span className="text-muted-foreground">—</span>;

/** A person's page for staff. A section the role does not hold arrives as `null` and is simply not drawn (never an empty table). */
export function UserDetailView({ detail }: { detail: UserDetail }) {
  const p = detail.profile;
  const tone = p.status === 'active' ? 'success' : p.status === 'suspended' ? 'warning' : 'danger';
  return (
    <div className="space-y-6">
      <Section title="Profile">
        <div className="flex flex-wrap items-center gap-4">
          <UserAvatar id={p.id} name={p.full_name || '?'} size="lg" />
          <div className="min-w-0 space-y-1">
            <h1 className="truncate text-2xl font-bold tracking-tight text-foreground">{p.full_name || 'No name'}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <RoleBadge role={p.role} />
              <Pill tone={tone}>{PROFILE_STATUS_LABELS[p.status] ?? p.status}</Pill>
              {p.trust_badges.map((b) => (
                <Pill key={b} tone="success">
                  {TRUST_BADGE_LABEL[b] ?? b}
                </Pill>
              ))}
              {p.member_badge ? <Pill tone="info">{p.member_badge}</Pill> : null}
            </div>
          </div>
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Email">{p.email ?? <None />}</Fact>
          <Fact label="Phone">{p.phone_number ?? <None />}</Fact>
          <Fact label="Account type">{p.account_type ? (ACCOUNT_TYPE_LABELS[p.account_type] ?? p.account_type) : <None />}</Fact>
          <Fact label="Agency">{p.agency ? <Link className="underline" href={`/agencies/${p.agency.slug}`}>{p.agency.business_name}</Link> : <None />}</Fact>
          <Fact label="Joined">{formatDateShort(p.created_at)}</Fact>
          <Fact label="Last sign-in">{p.last_sign_in_at ? when(p.last_sign_in_at) : 'Never'}</Fact>
          <Fact label="Id">
            <code className="break-all text-xs">{p.id}</code>
          </Fact>
        </dl>
      </Section>

      <Section title={`Listings (${detail.listings_total})`} hint={detail.listings_total > detail.listings.length ? `The newest ${detail.listings.length}.` : undefined}>
        {detail.listings.length === 0 ? (
          <Empty title="No listings" body="This person has not created a listing." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Ends</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.listings.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <Link href={`/admin/moderation/listings/${l.id}`} className="font-medium hover:underline">
                      {l.title}
                    </Link>
                  </TableCell>
                  <TableCell>{l.status.replace(/_/g, ' ')}</TableCell>
                  <TableCell>{formatDateShort(l.created_at)}</TableCell>
                  <TableCell>{l.expires_at ? formatDateShort(l.expires_at) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      {detail.verifications ? (
        <Section title="Verifications">
          {detail.verifications.length === 0 ? (
            <Empty title="None submitted" body="This person has not submitted a document." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reviewed</TableHead>
                  <TableHead>Valid until</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.verifications.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell>
                      {v.kind === 'phone' ? (
                        VERIFICATION_KIND_LABEL.phone
                      ) : (
                        <Link href={`/admin/verifications/${v.id}`} className="hover:underline">
                          {VERIFICATION_KIND_LABEL[v.kind] ?? v.kind}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell>
                      {VERIFICATION_STATUS_LABEL[v.status] ?? v.status}
                      {v.reason_code ? <span className="text-muted-foreground"> · {v.reason_code.replace(/_/g, ' ')}</span> : null}
                    </TableCell>
                    <TableCell>{v.reviewed_at ? formatDateShort(v.reviewed_at) : '—'}</TableCell>
                    <TableCell>{v.expires_on ? formatDateShort(v.expires_on) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      ) : null}

      {detail.reports ? (
        <Section title="Reports against this person" hint="Reports on their listings and on messages they sent. Resolve them from the moderation queue.">
          {detail.reports.listing.length === 0 && detail.reports.message.length === 0 ? (
            <Empty title="No reports" body="Nobody has reported this person’s listings or messages." />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {detail.reports.listing.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link href={`/admin/moderation/listings/${r.listing_id}`} className="font-medium hover:underline">
                      {r.listing_title}
                    </Link>{' '}
                    <ListingRefText value={r.listing_reference} />
                    <span className="text-muted-foreground"> · {r.reasons.join(', ').replace(/_/g, ' ') || 'no reason given'}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Pill tone={r.status === 'pending' ? 'danger' : 'neutral'}>{LISTING_REPORT_STATUS_LABEL[r.status] ?? r.status}</Pill>
                    <span className="text-xs text-muted-foreground">{formatDateShort(r.created_at)}</span>
                  </span>
                </li>
              ))}
              {detail.reports.message.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    Message report <span className="text-muted-foreground">· {r.reason.replace(/_/g, ' ')}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Pill tone={r.status === 'open' ? 'danger' : 'neutral'}>{MESSAGE_REPORT_STATUS_LABEL[r.status] ?? r.status}</Pill>
                    <span className="text-xs text-muted-foreground">{formatDateShort(r.created_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      {detail.orders ? (
        <Section title="Orders">
          {detail.orders.length === 0 ? (
            <Empty title="No orders" body="This person has not placed an order." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reference</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Placed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.orders.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <Link href={`/admin/payments/${o.id}`} className="font-mono hover:underline">
                        {o.reference}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <OrderStatusPill status={o.status as OrderStatusValue} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {o.currency} {money(o.total)}
                    </TableCell>
                    <TableCell>{when(o.created_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      ) : null}

      {detail.subscriptions ? (
        <Section title="Subscriptions">
          {detail.subscriptions.length === 0 ? (
            <Empty title="No subscription" body="This person has never held a plan." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Paid until</TableHead>
                  <TableHead>Ended</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.subscriptions.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      {s.plan_name} <span className="text-muted-foreground">· {s.billing_period}</span>
                    </TableCell>
                    <TableCell>
                      <Pill tone={s.status === 'active' ? 'success' : s.status === 'past_due' ? 'warning' : 'neutral'}>
                        {SUBSCRIPTION_STATUS_LABEL[s.status] ?? s.status}
                      </Pill>
                      {s.grace_until && s.status === 'past_due' ? <span className="ml-2 text-xs text-muted-foreground">grace to {formatDateShort(s.grace_until)}</span> : null}
                    </TableCell>
                    <TableCell>{formatDateShort(s.current_period_end)}</TableCell>
                    <TableCell>{s.ended_at ? `${formatDateShort(s.ended_at)}${s.end_reason ? ` · ${s.end_reason.replace(/_/g, ' ')}` : ''}` : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      ) : null}
    </div>
  );
}

/** The audit trail: what was done to this person and what they did as staff. Admin reads all of it, the other roles the rows they wrote. */
export function UserAuditTrail({ detail }: { detail: UserDetail }) {
  return (
    <Section
      title="Audit trail"
      hint={detail.audit_scope === 'all' ? 'Everything done to this account and by it.' : 'Only the entries you made. An Admin can read the rest.'}
    >
      {detail.audit.length === 0 ? (
        <Empty title="Nothing to show" body="No audit entries match." />
      ) : (
        <ol className="divide-y divide-border text-sm">
          {detail.audit.map((a) => (
            <li key={a.id} className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr_auto] sm:gap-4">
              <span className="text-xs text-muted-foreground">{when(a.created_at)}</span>
              <span>
                <span className="font-medium text-foreground">{auditLabel(a.action)}</span>
                {auditDetail(a) ? <span className="text-muted-foreground"> · {auditDetail(a)}</span> : null}
              </span>
              <span className="text-xs text-muted-foreground">{a.actor_name ?? 'System'}</span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
