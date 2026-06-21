import React from 'react';
import { redirect } from 'next/navigation';
import { getMyProfile, listBrokers } from '@kiraylink/api';
import Link from 'next/link';
import { PlusCircle, Search, AlertTriangle } from 'lucide-react';
import { BrokerList } from '@/components/brokers/BrokerList';
import { CreateBrokerModal } from '@/components/brokers/CreateBrokerModal';
import { prisma } from '@kiraylink/database';

export const metadata = { title: 'Brokers Management | KirayLink' };

export default async function BrokersPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  const { data: profile } = await getMyProfile();
  if (!profile || !['city_admin', 'subcity_admin', 'super_admin'].includes(profile.role)) {
    redirect('/portal/unauthorized');
  }

  const page = Number(searchParams.page) || 1;
  const search = searchParams.search as string | undefined;

  const { data: brokers, total } = await listBrokers({ page, pageSize: 20, search });

  // Get sub-cities for the modal based on actor role
  let subCities: any[] = [];
  if (profile.role === 'city_admin' || profile.role === 'super_admin') {
    const cityScope = profile.role === 'city_admin' 
      ? (await (prisma as any).cityAdminProfile.findUnique({ where: { id: profile.id } }))?.assigned_city_id
      : undefined;

    subCities = await prisma.subCity.findMany({
      ...(cityScope ? { where: { city_id: cityScope } } : {}),
      select: { id: true, name: true, city: { select: { name: true } } },
      orderBy: [{ city: { name: 'asc' } }, { name: 'asc' }],
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gray-800 p-6 rounded-lg border border-gray-700">
        <div>
          <h2 className="text-2xl font-bold text-white">Brokers Management</h2>
          <p className="text-gray-400 text-sm mt-1">
            Register and manage local brokers (Delalas).
          </p>
        </div>
        <CreateBrokerModal actorRole={profile.role} subCities={subCities} />
      </div>

      <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden">
        <div className="p-4 border-b border-gray-700 flex flex-col sm:flex-row justify-between gap-4">
          <form className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
            <input
              type="text"
              name="search"
              defaultValue={search}
              placeholder="Search by name or phone..."
              className="w-full pl-9 pr-4 py-2 bg-gray-900 border border-gray-700 rounded-lg text-sm text-gray-100 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none"
            />
          </form>
          <div className="text-sm text-gray-400 flex items-center">
            Total Brokers: <span className="text-white font-medium ml-1">{total}</span>
          </div>
        </div>

        <BrokerList brokers={brokers || []} />
      </div>
    </div>
  );
}
