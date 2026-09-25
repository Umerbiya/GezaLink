import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getContactAttemptDetail, getCustomerCaseSummary, getCallCenterSubCities } from '@Gezalink/api';
import { ContactAttemptDetail } from '@/components/call-center/ContactAttemptDetail';
import { PipelineProgress } from '@/components/call-center/PipelineProgress';

export const metadata = { title: 'Contact Request | Gezalink Portal' };

interface PageProps { params: Promise<{ attemptId: string }> }

export default async function ContactAttemptPage({ params }: PageProps) {
  const { attemptId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const { data, error } = await getContactAttemptDetail(attemptId);
  if (error || !data) notFound();

  // Phase 3 (intake depth) — the left-column history panel and the "find me
  // something else" sub-city picker both need data the base detail fetch
  // above doesn't carry.
  const [summaryRes, subCityRes] = await Promise.all([
    data.customer_identity_id ? getCustomerCaseSummary(data.customer_identity_id) : Promise.resolve(null),
    getCallCenterSubCities(),
  ]);

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <PipelineProgress status={data.status === 'converted' ? 'new' : 'contact'} />
      <ContactAttemptDetail
        attempt={data}
        customerSummary={summaryRes?.data ?? null}
        subCities={subCityRes.data ?? []}
      />
    </div>
  );
}
