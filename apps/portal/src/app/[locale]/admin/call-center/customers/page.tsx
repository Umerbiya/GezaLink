import { redirect } from 'next/navigation';
import {
  getMyProfile, searchCustomers, getCallCenterWorkstation, getCallCenterSubCities,
} from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { CustomerDirectory } from '@/components/call-center/CustomerDirectory';

export const metadata = { title: 'Customers | Gezalink Portal' };

/**
 * Customer lookup (Phase 1 — docs/callcenter/sep_25_implementationplan.md §3.1).
 *
 * The index the 360 never had. `/customers/[identityId]` has been live since
 * Phase 2 but was reachable only from a lead or attempt that already knew the id,
 * so an agent taking a cold call could not identify the person on the line at all.
 *
 * `?q=` is read server-side rather than left to the client so the lookup is
 * linkable, survives a refresh, and — the reason it matters operationally — is a
 * URL the hub's search box on any of the five queues can navigate straight to.
 */

interface PageProps {
  searchParams: Promise<{ q?: string | string[] }>;
}

/**
 * Mirrors CASE_VIEW_ROLES in packages/api/src/customer-cases.ts and the
 * /admin/call-center/customers rule in middleware.ts — three layers that must
 * agree, of which the server action is the real one.
 */
const DIRECTORY_ROLES = ['super_admin', 'call_center_agent', 'advisor'];
/** Intake is the agent's job; an advisor reads the directory but files nothing. */
const BRIEF_ROLES = ['super_admin', 'call_center_agent'];

export default async function CustomersPage({ searchParams }: PageProps) {
  const { data: actor } = await getMyProfile();
  if (!actor || !DIRECTORY_ROLES.includes(actor.role)) redirect('/admin');

  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? '';

  const canTakeBriefs = BRIEF_ROLES.includes(actor.role);

  const [searchRes, hubRes, subCityRes] = await Promise.all([
    query ? searchCustomers(query) : Promise.resolve(null),
    // Returns UNAUTHORIZED for an advisor, and CallCenterHub renders nothing for a
    // null summary — deliberate, per its own comment: a tab strip whose other tabs
    // all 403 is worse than no chrome.
    getCallCenterWorkstation(),
    canTakeBriefs ? getCallCenterSubCities() : Promise.resolve(null),
  ]);

  return (
    <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2 space-y-6">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <CustomerDirectory
        initialQuery={query}
        initialResult={searchRes?.data ?? null}
        initialError={searchRes?.error?.message ?? null}
        subCities={subCityRes?.data ?? []}
        canTakeBriefs={canTakeBriefs}
      />
    </div>
  );
}
