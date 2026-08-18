import { redirect } from 'next/navigation';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';
import { AccountNav } from '@/components/marketplace/account-nav';
import { SignOutButton } from '@/components/marketplace/sign-out-button';

/**
 * Authenticated tenant account shell. Server-validated guard (the source of
 * truth): unauthenticated visitors are prompted to sign in and authenticated
 * users without a tenant profile are routed to finish setup — both via the
 * home-page auth modal (params consumed by AuthIntentOpener), landing back on
 * /account afterwards.
 */
export default async function AccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { userId, hasProfile } = await getPublicAuthState();
  if (!userId) redirect(`/${locale}?signin=1&redirect=/account`);
  if (!hasProfile) redirect(`/${locale}?complete_profile=1&redirect=/account`);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[220px_1fr] lg:px-8">
      <aside className="lg:sticky lg:top-20 lg:self-start">
        <AccountNav />
        <div className="mt-2 border-t border-border pt-2 lg:block">
          <SignOutButton />
        </div>
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
