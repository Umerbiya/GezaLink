import { redirect } from 'next/navigation';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { AccountNav } from '@/components/marketplace/account-nav';
import { SignOutButton } from '@/components/marketplace/sign-out-button';

/**
 * Authenticated tenant account shell. The proxy already blocks unauthenticated
 * access to `/account/*`; this adds a server-side guard (redirects to home if
 * the session isn't a tenant) and renders the account sub-navigation.
 */
export default async function AccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { data: profile } = await getTenantProfile();
  if (!profile) redirect(`/${locale}`);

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
