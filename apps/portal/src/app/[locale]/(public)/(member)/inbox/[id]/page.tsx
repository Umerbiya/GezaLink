import { notFound } from 'next/navigation';
import { ThreadView } from '@/components/inbox/thread-view';

export const dynamic = 'force-dynamic';

/** One conversation (S5.6). The thread loads and refreshes on the client (the server only checks the id is a UUID); push notices link here. */
export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  return <ThreadView key={id} id={id} />;
}
