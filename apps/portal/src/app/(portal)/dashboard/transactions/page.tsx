import { getTransactions, getMyProfile } from '@Gezalink/api';
import { prisma } from '@Gezalink/database';
import { TransactionList } from '@/components/transactions/TransactionList';
import { TransactionSubCityFilter } from '@/components/transactions/TransactionSubCityFilter';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollText } from 'lucide-react';

export const metadata = {
  title: 'Transactions | Gezalink Portal',
};

interface PageProps {
  searchParams: {
    sub_city_id?: string;
  };
}

export default async function TransactionsPage({ searchParams }: PageProps) {
  const resolved = await searchParams;
  const { data: actor } = await getMyProfile();

  // City/Super Admins can narrow across sub-cities; SubCity Admins are hard-scoped
  // to their own sub-city in getTransactions, so no filter is offered to them.
  const canFilterSubCity = actor?.role === 'super_admin' || actor?.role === 'city_admin';
  const subCities = canFilterSubCity
    ? await prisma.subCity.findMany({
        ...(actor?.role === 'city_admin' && {
          where: { city_id: (await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } }))?.assigned_city_id },
        }),
        orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
        select: { id: true, name: true, city: { select: { name: true } } },
      })
    : [];

  const { data: transactions, error } = await getTransactions({ sub_city_id: resolved.sub_city_id });

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex flex-col md:flex-row justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Transactions</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            View all closed deals and their financial ledger details.
          </p>
        </div>
        {canFilterSubCity && subCities.length > 0 && (
          <TransactionSubCityFilter subCities={subCities} current={resolved.sub_city_id} />
        )}
      </div>

      {error ? (
        <Card className="border-destructive/50 bg-destructive/10">
          <CardContent className="pt-6">
            <p className="text-destructive font-medium">Failed to load transactions: {error.message}</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ScrollText className="w-5 h-5 text-primary" />
              <CardTitle>Closed Deals</CardTitle>
            </div>
            <CardDescription>
              A history of executed listing transactions across your jurisdiction.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <TransactionList transactions={transactions || []} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
