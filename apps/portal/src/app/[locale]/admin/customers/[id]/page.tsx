import { notFound, redirect } from 'next/navigation';
import { couldAct, resolveActor } from '@Gezalink/api/domain';
import { getCustomer360 } from '@Gezalink/api/actions/customers';
import { Customer360 } from '@/components/customers/Customer360';
import { BackButton } from '@/components/ui/back-button';

export const metadata = { title: 'Customer | Gezalink Portal' };

interface PageProps { params: Promise<{ id: string }> }

/**
 * Customer 360 (stage-3.md Phase 3.4). Access is the action's: `getCustomer360`
 * asks the permission matrix over every place the customer appears, and returns
 * only the part this viewer may see (`scope_limited` says when that is partial).
 * An id outside the viewer's reach reads as absent, not forbidden.
 *
 * The three button flags are the matrix's resource-free answer ("is this in the
 * role's repertoire"); each domain write re-checks against the real row.
 */
export default async function CustomerPage({ params }: PageProps) {
  const { id } = await params;
  const [{ data: actor }, res] = await Promise.all([resolveActor(), getCustomer360(id)]);
  if (!actor) redirect('/auth/login');
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error?.code === 'FORBIDDEN') notFound();
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load the customer: {res.error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <BackButton href="/admin/customers" label="Customers" />
      <Customer360
        customer={res.data}
        can={{
          update: couldAct(actor, 'customer.update'),
          setStatus: couldAct(actor, 'customer.set_status'),
          merge: couldAct(actor, 'customer.merge'),
        }}
      />
    </div>
  );
}
