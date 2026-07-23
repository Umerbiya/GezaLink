import { getAuditLogs, getMyProfile, listCities } from '@Gezalink/api';
import { AuditLogTable } from '@/components/audit/AuditLogTable';

export const metadata = { title: 'Audit Log | Gezalink Portal' };

export default async function AuditLogPage() {
  const { data: actor } = await getMyProfile();
  const isSuperAdmin = actor?.role === 'super_admin';

  const [{ data: logs, nextCursor, error }, citiesRes] = await Promise.all([
    getAuditLogs({ pageSize: 50 }),
    isSuperAdmin ? listCities() : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  if (error || !logs) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load audit logs: {error?.message ?? 'Unknown error'}</p>
      </div>
    );
  }

  const cities = (citiesRes.data ?? []).map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <AuditLogTable
        initialLogs={logs}
        initialNextCursor={nextCursor}
        cities={cities}
        isSuperAdmin={isSuperAdmin}
      />
    </div>
  );
}
