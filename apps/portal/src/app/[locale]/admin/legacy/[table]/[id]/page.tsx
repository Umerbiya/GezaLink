import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getMyProfile, resolveLegacyRecord } from '@Gezalink/api';

export const metadata = { title: 'Legacy record | Gezalink Portal' };

interface PageProps {
  params: Promise<{ table: string; id: string }>;
}

/**
 * Landing page for pre-rewrite CRM links (stage-3.md Phase 3.1; diagnosis §8.2).
 *
 * `next.config.ts` sends `/admin/leads/:id`, `/admin/call-center/lead/:id`,
 * `/admin/call-center/requests/:id` and `/admin/call-center/:attemptId` here as
 * `/admin/legacy/{leads,property_requests,contact_attempts}/:id`. The id is looked
 * up in `legacy_record_map` and the viewer is redirected to the requirement or
 * inquiry it became. The destination page does its own access check.
 *
 * Ids that were archived without a successor get a plain notice instead.
 */
export default async function LegacyRecordPage({ params }: PageProps) {
  const { table, id } = await params;

  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  const { data: dest, error } = await resolveLegacyRecord(table, id);
  if (error?.code === 'NOT_FOUND') notFound();
  if (error || !dest) redirect('/admin');

  if (dest.kind === 'redirect') redirect(dest.href);

  return (
    <div className="mx-auto max-w-xl space-y-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">Archived record</h1>
      <p className="text-sm text-muted-foreground">
        This {dest.sourceTable.replace(/_/g, ' ')} record predates the requirement workflow and
        has no live page. It was kept in the archive, not deleted.
      </p>
      {dest.note && <p className="rounded-md border border-border bg-muted/30 p-3 text-sm text-foreground">{dest.note}</p>}
      {actor.role === 'super_admin' && (
        <p className="font-mono text-xs text-muted-foreground">
          {dest.sourceTable} / {dest.sourceId}
        </p>
      )}
      <Link href="/admin" className="inline-block text-sm font-medium text-primary hover:underline">
        Back to dashboard
      </Link>
    </div>
  );
}
