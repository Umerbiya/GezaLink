import { getFieldApplications } from '@Gezalink/api';
import { FileText, Phone } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { FilterTabs } from '@/components/subcity/filter-tabs';

export const metadata = { title: 'Broker Applications | Gezalink Portal' };

const STATUS_TONE: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'secondary',
  approved: 'default',
  rejected: 'destructive',
};

export default async function SubcityApplicationsPage({
  searchParams,
}: {
  searchParams: { status?: string };
}) {
  const { status = 'all' } = await searchParams;
  const { data: apps, error } = await getFieldApplications(status);

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">Broker Applications</h1>
        <p className="text-sm text-muted-foreground">Review and approve broker applications in your subcity.</p>
      </div>

      <FilterTabs
        basePath="/dashboard/subcity/applications"
        current={status}
        options={[
          { value: 'all', label: 'All' },
          { value: 'pending', label: 'Pending' },
          { value: 'approved', label: 'Approved' },
          { value: 'rejected', label: 'Rejected' },
        ]}
      />

      {error ? (
        <p className="text-sm text-destructive">Could not load applications.</p>
      ) : apps && apps.length > 0 ? (
        <div className="space-y-3">
          {apps.map((a) => (
            <Link key={a.id} href={`/dashboard/subcity/applications/${a.id}`}>
              <Card className="p-4 transition-colors hover:bg-muted/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">{a.full_name}</p>
                    <p className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground">
                      <Phone className="h-3.5 w-3.5" /> {a.phone}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {a.subcity_name} · {new Date(a.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Badge variant={STATUS_TONE[a.status] ?? 'outline'} className="capitalize">
                      {a.status}
                    </Badge>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <FileText className="h-3.5 w-3.5" /> {a.document_count}
                    </span>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">No applications found.</p>
      )}
    </div>
  );
}
