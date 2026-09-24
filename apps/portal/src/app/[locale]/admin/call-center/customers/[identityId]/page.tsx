import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getCustomerCaseSummary } from '@Gezalink/api';
import { CustomerCaseView } from '@/components/call-center/CustomerCaseView';

export const metadata = { title: 'Customer History | Gezalink Portal' };

interface PageProps { params: Promise<{ identityId: string }> }

export default async function CustomerCasePage({ params }: PageProps) {
  const { identityId } = await params;
  const { data: actor } = await getMyProfile();
  // Mirrors CASE_VIEW_ROLES in packages/api/src/customer-cases.ts and the
  // /admin/call-center/customers rule in middleware.ts. `advisor` is admitted
  // because the advisor owns the customer relationship this page is about.
  if (!actor || !['super_admin', 'call_center_agent', 'advisor'].includes(actor.role)) redirect('/admin');

  const { data, error } = await getCustomerCaseSummary(identityId);
  if (error || !data) notFound();

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CustomerCaseView summary={data} />
    </div>
  );
}
