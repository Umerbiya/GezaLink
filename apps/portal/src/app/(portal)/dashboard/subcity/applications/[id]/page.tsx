import { getFieldApplication } from '@Gezalink/api';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { ApplicationActions } from '@/components/subcity/application-actions';
import { Lightbox } from '@/components/subcity/field-ui';

export const metadata = { title: 'Application Detail | Gezalink Portal' };

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-3 py-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-right text-sm font-medium text-foreground">{value || '—'}</span>
    </div>
  );
}

export default async function ApplicationDetailPage({ params }: { params: { id: string } }) {
  const { id } = await params;
  const { data: app, error } = await getFieldApplication(id);
  if (error || !app) notFound();

  const docKeys = [app.documents.national_id, app.documents.profile_photo, app.documents.business_license]
    .filter(Boolean)
    .concat(app.documents.additional) as string[];
  const docLabels = ['National ID', 'Profile Photo', 'Business License'].slice(
    0,
    [app.documents.national_id, app.documents.profile_photo, app.documents.business_license].filter(Boolean).length,
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-24">
      <Link href="/dashboard/subcity/applications" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Applications
      </Link>

      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-foreground">{app.full_name}</h1>
        <Badge variant={app.status === 'approved' ? 'default' : app.status === 'rejected' ? 'destructive' : 'secondary'} className="capitalize">
          {app.status}
        </Badge>
      </div>

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold text-foreground">Applicant</h2>
        <Field label="Phone" value={app.phone} />
        <Field label="Email" value={app.email} />
        <Field label="SubCity" value={app.subcity_name} />
        <Field label="Experience" value={app.years_experience} />
        <Field label="Company / Agency" value={app.company_name} />
        <Field label="National ID No." value={app.national_id_number} />
        <Field label="Business License No." value={app.business_license_no} />
      </Card>

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-foreground">Documents</h2>
        <Lightbox images={docKeys} labels={docLabels} />
      </Card>

      {app.status === 'rejected' && app.rejection_reason ? (
        <Card className="border-destructive/30 bg-destructive/5 p-4">
          <p className="text-sm font-semibold text-destructive">Rejection reason</p>
          <p className="mt-1 text-sm text-foreground">{app.rejection_reason}</p>
        </Card>
      ) : null}

      {app.status === 'pending' ? <ApplicationActions applicationId={app.id} applicantName={app.full_name} /> : null}
    </div>
  );
}
