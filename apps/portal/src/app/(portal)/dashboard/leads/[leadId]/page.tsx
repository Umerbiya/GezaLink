import { getLeadDetail, getOfferHistory } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { LeadDetail } from '@/components/leads/LeadDetail';
import { NegotiationPanel } from '@/components/leads/NegotiationPanel';

interface PageProps {
  params: { leadId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Lead Detail | Gezalink Portal` };
}

export default async function LeadDetailPage({ params }: PageProps) {
  const resolved = await params;
  const { data: lead, error } = await getLeadDetail(resolved.leadId);

  if (error || !lead) {
    notFound();
  }

  const { data: offers } = await getOfferHistory(resolved.leadId);

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeadDetail lead={lead} />
      <NegotiationPanel leadId={lead.id} status={lead.status} initialOffers={offers ?? []} />
    </div>
  );
}
