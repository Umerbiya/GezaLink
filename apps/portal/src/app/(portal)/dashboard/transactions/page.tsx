import { getTransactions, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { redirect } from 'next/navigation';
import { TransactionsTable, type TransactionRow } from '@/components/transactions/TransactionsTable';
import { Card, CardContent } from '@/components/ui/card';

export const metadata = {
  title: 'Transactions | Gezalink Portal',
};

interface PageProps {
  searchParams: Promise<{
    sub_city_id?: string;
  }>;
}

export default async function TransactionsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: actor } = await getMyProfile();
  if (!actor) redirect('/auth/login');
  if (!['super_admin', 'city_admin', 'subcity_admin', 'city_finance'].includes(actor.role)) {
    redirect('/dashboard');
  }

  // City / Super / Finance admins can narrow across sub-cities; SubCity Admins are
  // hard-scoped to their own sub-city in getTransactions, so no filter is offered.
  const canFilterSubCity =
    actor.role === 'super_admin' || actor.role === 'city_admin' || actor.role === 'city_finance';

  const [{ data: transactions, error }, subCities] = await Promise.all([
    getTransactions({ sub_city_id: resolved.sub_city_id }),
    canFilterSubCity
      ? prisma.subCity.findMany({
          ...((actor.role === 'city_admin' || actor.role === 'city_finance') && {
            where: {
              city_id:
                actor.role === 'city_admin'
                  ? (await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id
                  : (await prisma.cityFinanceProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id,
            },
          }),
          orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
          select: { id: true, name: true, city: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);

  return (
    <div className="max-w-7xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      {error ? (
        <Card className="border-destructive/50 bg-destructive/10">
          <CardContent className="pt-6">
            <p className="text-destructive font-medium">Failed to load transactions: {error.message}</p>
          </CardContent>
        </Card>
      ) : (
        <TransactionsTable
          transactions={(transactions ?? []) as unknown as TransactionRow[]}
          total={transactions?.length ?? 0}
          subCities={subCities}
          actorRole={actor.role}
          currentSubCity={resolved.sub_city_id}
        />
      )}
    </div>
  );
}
