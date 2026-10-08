import { notFound, redirect } from 'next/navigation';
import { getInquiryDetail } from '@Gezalink/api/actions/inquiries';
import { getIntakeSubCities } from '@Gezalink/api/actions/intake';
import { searchCustomers } from '@Gezalink/api/actions/customers';
import { getMyProfile } from '@Gezalink/api';
import { InquiryHandler } from '@/components/intake/InquiryHandler';

export const metadata = { title: 'Inquiry | Gezalink Portal' };

interface PageProps { params: Promise<{ id: string }> }

/**
 * Handle one inquiry (stage-3.md Phase 3.2). The inbox's row link lands here.
 *
 * `getInquiryDetail` asks `canReachInquiry` — the question `linkInquiry` asks
 * before it writes — so a page that renders is a page whose buttons will work,
 * and an inquiry outside the agent's cities is a redirect, not a half-rendered
 * form.
 */
export default async function InquiryPage({ params }: PageProps) {
  const { id } = await params;

  const [detailRes, subCitiesRes, { data: actor }] = await Promise.all([
    getInquiryDetail(id),
    getIntakeSubCities(),
    getMyProfile(),
  ]);

  if (detailRes.error?.code === 'FORBIDDEN') redirect('/admin');
  if (detailRes.error?.code === 'NOT_FOUND') notFound();
  if (detailRes.error || !detailRes.data) {
    return <div className="p-6 text-destructive">Failed to load the inquiry: {detailRes.error?.message}</div>;
  }

  // Answer "do we already know this person" before the agent has to ask. Only
  // for an open inquiry that carries a contact and has not been identified yet;
  // a failed search is simply no head start — the form's own Search still works.
  const inquiry = detailRes.data;
  const contact = inquiry.contact ?? inquiry.contactName;
  const searchRes =
    !inquiry.handled && !inquiry.customer && contact && contact.trim().length >= 2
      ? await searchCustomers(contact)
      : null;

  return (
    <div className="mx-auto max-w-6xl py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <InquiryHandler
        inquiry={inquiry}
        initialSearch={searchRes?.data ?? null}
        subCities={subCitiesRes.data ?? []}
        // Intake changes a requirement only while it is new/qualifying; once an
        // advisor owns it, only a super_admin may still attach to it from here.
        canAttachToAdvisorOwned={actor?.role === 'super_admin'}
      />
    </div>
  );
}
