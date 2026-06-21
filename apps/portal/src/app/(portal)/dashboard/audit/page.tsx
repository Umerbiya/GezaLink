import { getAuditLogs } from '@kiraylink/api';
import { AuditLogTable } from '@/components/audit/AuditLogTable';

export const metadata = { title: 'Audit Log | KirayLink Portal' };

export default async function AuditLogPage({ searchParams }: { searchParams: { action?: string; entity_type?: string; actor_id?: string } }) {
  const resolved = await searchParams;
  const { data: logs, error } = await getAuditLogs({
    action: resolved.action,
    entity_type: resolved.entity_type,
    actor_id: resolved.actor_id,
  });

  if (error || !logs) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-zinc-500">Failed to load audit logs: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <AuditLogTable logs={logs} />
    </div>
  );
}
