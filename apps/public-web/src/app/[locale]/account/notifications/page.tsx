import { getServerSession } from '@kiraylink/api/auth';
import { redirect } from 'next/navigation';
import { NotificationsClient } from './NotificationsClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Notifications | KirayLink',
};

export default async function NotificationsPage({ params }: { params: { locale: string } }) {
  const { data: session } = await getServerSession();
  if (!session?.user) redirect(`/${params.locale}/auth/login`);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Notifications</h1>
      <NotificationsClient userId={session.user.id} />
    </div>
  );
}
