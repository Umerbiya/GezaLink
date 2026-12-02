import { redirect } from 'next/navigation';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';
import { PageContainer } from '@/components/marketplace/page-shell';

/**
 * The listing wizard's shell (S3.5): signed-in only, and without the account sidebar, so the steps get the width and the
 * attention. Same guard as `(member)`: the middleware checks only that a session cookie exists, this checks it is a live one.
 */
export default async function WizardLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { userId } = await getPublicAuthState();
  if (!userId) redirect(`/${locale}?signin=1&redirect=/dashboard`);
  return <PageContainer className="py-6 sm:py-10">{children}</PageContainer>;
}
