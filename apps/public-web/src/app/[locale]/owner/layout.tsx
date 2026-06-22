import { redirect } from 'next/navigation';
import { getServerSession } from '@kiraylink/api/auth';
import { prisma } from '@kiraylink/database';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function OwnerLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { data: { user }, error } = await getServerSession();

  if (error || !user) {
    redirect('/auth/login?redirect=/owner/listings');
  }

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });

  if (!profile || profile.role !== 'direct_owner') {
    redirect('/');
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex">
              <Link href="/owner/listings" className="text-xl font-bold text-indigo-600">
                Owner Dashboard
              </Link>
            </div>
            <div className="flex items-center space-x-4">
              {profile.identity_verification_status !== 'verified' && (
                <Link href="/auth/register/identity" className="text-sm font-medium text-amber-600 hover:text-amber-500">
                  Verify Identity
                </Link>
              )}
              <div className="text-sm text-slate-700 font-medium">{profile.full_name}</div>
            </div>
          </div>
        </div>
      </header>
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>
    </div>
  );
}
