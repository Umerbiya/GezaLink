import { redirect } from 'next/navigation';
import { getServerSession } from '@kiraylink/api/auth';
import { prisma } from '@kiraylink/database';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function BrokerLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { data: { user }, error } = await getServerSession();

  if (error || !user) {
    redirect('/auth/login?redirect=/broker/dashboard');
  }

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (!profile || profile.role !== 'local_broker') {
    redirect('/?error=access_denied');
  }

  const brokerProfile = await prisma.localBrokerProfile.findUnique({
    where: { id: user.id },
  });

  const isFlagged = brokerProfile?.compliance_flag;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center gap-6">
              <Link href="/broker/dashboard" className="text-xl font-bold text-indigo-600">
                Broker Portal
              </Link>
              <nav className="hidden md:flex space-x-4">
                <Link href="/broker/dashboard" className="text-sm font-medium text-slate-600 hover:text-slate-900">Dashboard</Link>
                <Link href="/broker/listings" className="text-sm font-medium text-slate-600 hover:text-slate-900">My Listings</Link>
                <Link href="/broker/commissions" className="text-sm font-medium text-slate-600 hover:text-slate-900">Commissions</Link>
              </nav>
            </div>
            <div className="flex items-center space-x-4">
              <div className="text-sm text-slate-700 font-medium">{profile.full_name}</div>
            </div>
          </div>
        </div>
      </header>

      {isFlagged && (
        <div className="w-full bg-rose-600 px-4 py-3 text-center shadow-md">
          <p className="text-sm font-bold text-white">
            Your account has a compliance flag. Contact your SubCity Admin. New listings are blocked until resolved.
          </p>
        </div>
      )}

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  );
}
