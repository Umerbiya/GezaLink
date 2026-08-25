import { redirect } from 'next/navigation';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';
import { AccountNav } from '@/components/marketplace/account-nav';
import { SignOutButton } from '@/components/marketplace/sign-out-button';

/**
 * Authenticated tenant account shell. Server-validated guard (the source of
 * truth): unauthenticated visitors are prompted to sign in via the home-page
 * auth modal (`?signin=1` is consumed by AuthIntentOpener) and land back on
 * /account afterwards. All auth paths (phone OTP, email OTP, Google) create
 * the tenant profile atomically, so a signed-in session without a profile is
 * treated as a server-side error rather than a UX branch.
 */
export default async function AccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { userId } = await getPublicAuthState();
  if (!userId) redirect(`/${locale}?signin=1&redirect=/account`);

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
