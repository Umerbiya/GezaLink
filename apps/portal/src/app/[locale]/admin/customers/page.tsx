import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { CustomerDirectory } from '@/components/customers/CustomerDirectory';

export const metadata = { title: 'Customers | Gezalink Portal' };

/**
 * `/admin/customers` (stage-3.md route table): search only. Access is the
 * action's — `searchCustomers` is scoped and masked by the permission matrix;
 * `route-rules.ts` is the coarse door in front.
 */
export default async function CustomersPage() {
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');

  return (
    <div className="mx-auto max-w-4xl space-y-5 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Customers</h1>
        <p className="text-sm text-muted-foreground">Find someone by phone number, email, Telegram handle or name.</p>
      </div>
      <CustomerDirectory />
    </div>
  );
}
