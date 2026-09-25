import { getLeadDetail, getMyProfile } from '@Gezalink/api';
import { notFound } from 'next/navigation';
import { LeadDetail } from '@/components/leads/LeadDetail';

interface PageProps {
  params: { leadId: string };
}

export async function generateMetadata({ params }: PageProps) {
  return { title: `Lead Detail | Gezalink Portal` };
}

export default async function LeadDetailPage({ params }: PageProps) {
  const resolved = await params;
  const [{ data: lead, error }, { data: actor }] = await Promise.all([
    getLeadDetail(resolved.leadId),
    getMyProfile(),
  ]);

  if (error || !lead) {
    notFound();
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <LeadDetail lead={lead} role={actor?.role} />
    </div>
  );
}
