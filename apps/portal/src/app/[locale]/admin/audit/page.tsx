import { getAuditLogs } from '@Gezalink/api';
import { AuditLogTable } from '@/components/audit/AuditLogTable';

export const metadata = { title: 'Audit Log | Gezalink Portal' };

export default async function AuditLogPage() {
  const { data: logs, nextCursor, error } = await getAuditLogs({ pageSize: 50 });

  if (error || !logs) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load audit logs: {error?.message ?? 'Unknown error'}</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <AuditLogTable initialLogs={logs} initialNextCursor={nextCursor} />
    </div>
  );
}
