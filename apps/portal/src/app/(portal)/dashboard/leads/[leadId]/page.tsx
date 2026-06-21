import { getLeadDetail } from '@kiraylink/api';
import { notFound } from 'next/navigation';
import { LeadDetail } from '@/components/leads/LeadDetail';

interface PageProps {
  params: { leadId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Lead Detail | KirayLink Portal` };
}

export default async function LeadDetailPage({ params }: PageProps) {
  const resolved = await params;
  const { data: lead, error } = await getLeadDetail(resolved.leadId);

  if (error || !lead) {
    notFound();
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeadDetail lead={lead} />
    </div>
  );
}
